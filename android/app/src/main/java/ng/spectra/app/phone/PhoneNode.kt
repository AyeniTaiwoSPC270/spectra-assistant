package ng.spectra.app.phone

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.PhoneGateway
import ng.spectra.app.data.PhoneRequestDto
import ng.spectra.app.data.Power
import ng.spectra.app.data.Session

/** Does one thing on the phone for one power. May throw [SecurityException] if Android withdrew the permission meanwhile. */
fun interface PhoneHandler {
    suspend fun handle(args: JsonObject): JsonElement
}

/**
 * Answers the requests she leaves for this phone. Every request goes through [PowerGate] first, a
 * handler only runs for a power that is switched on and permitted, a handler that fails or takes too
 * long is answered as denied with no detail (an exception message never leaves the phone), and what
 * is logged here is only which power and the outcome.
 */
class PhoneNode(
    private val gateway: PhoneGateway,
    private val gate: PowerGate,
    private val handlers: Map<Power, PhoneHandler>,
    private val log: PhoneActivityLog,
    private val handlerTimeoutMs: Long = 8_000,
) {
    private val handled = LinkedHashSet<Long>()

    suspend fun onRequest(session: Session, request: PhoneRequestDto) {
        if (!firstTime(request.id)) return
        val power = Power.forCapability(request.capability)
        val handler = power?.let { handlers[it] }
        if (power == null || handler == null) return answer(session, request.id, null)
        if (gate.check(power) is Gate.Blocked) {
            log.record(power, "denied")
            return answer(session, request.id, null)
        }
        val result = try {
            withTimeout(handlerTimeoutMs) { handler.handle(request.args) }
        } catch (e: TimeoutCancellationException) {
            log.record(power, "failed")
            return answer(session, request.id, null)
        } catch (e: CancellationException) {
            throw e // the connection was torn down: not an answer
        } catch (e: SecurityException) {
            log.record(power, "denied")
            return answer(session, request.id, null)
        } catch (e: Exception) {
            log.record(power, "failed")
            return answer(session, request.id, null)
        }
        log.record(power, "answered")
        answer(session, request.id, result)
    }

    /** Answers whatever is still waiting on the server, for a request that arrived while the phone was not listening. */
    suspend fun catchUp(session: Session) {
        val pending = (gateway.phoneRequests(session) as? ApiResult.Ok)?.value ?: return
        pending.forEach { onRequest(session, it) }
    }

    private suspend fun answer(session: Session, id: Long, result: JsonElement?) {
        // A request the server already closed (it timed out, or another phone answered) is ignored quietly.
        gateway.answerPhone(session, id, answered = result != null, result = result)
    }

    @Synchronized
    private fun firstTime(id: Long): Boolean {
        if (!handled.add(id)) return false
        if (handled.size > 50) handled.remove(handled.first())
        return true
    }
}
