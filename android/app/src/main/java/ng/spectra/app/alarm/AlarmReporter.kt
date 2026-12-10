package ng.spectra.app.alarm

import kotlinx.coroutines.delay
import ng.spectra.app.data.AlarmEventGateway
import ng.spectra.app.data.AlarmEventWrite
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager

/**
 * Tells the server what happened to an alarm he marked "must wake me", and only those. A report that does not get
 * through is tried again a few times: a dismissal the server never hears about would let it tell someone he is up.
 */
class AlarmReporter(
    private val gateway: AlarmEventGateway,
    private val sessions: SessionManager,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) {
    /** True when the server has the report, or there was nothing to report. */
    suspend fun report(alarm: Alarm, event: String, ringAt: Long): Boolean {
        if (!alarm.escalate) return true
        val session = sessions.session.value ?: return false
        val write = AlarmEventWrite(alarm.id, event, alarm.label.ifBlank { alarm.time }, ringAt, alarm.escalate)
        repeat(ATTEMPTS) { attempt ->
            when (val result = gateway.alarmEvent(session, write)) {
                is ApiResult.Ok -> return true
                is ApiResult.Failed -> if (result.kind == FailureKind.Unauthorized || result.kind == FailureKind.Rejected) return false
            }
            if (attempt < ATTEMPTS - 1) pause(RETRY_MS * (attempt + 1))
        }
        return false
    }

    companion object {
        // A receiver only has about ten seconds, so this is quick: three tries, a second and a half apart at first.
        const val ATTEMPTS = 3
        const val RETRY_MS = 1_500L
    }
}
