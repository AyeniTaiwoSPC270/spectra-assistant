package ng.spectra.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data class Ready<T>(val value: T) : Load<T>

    /** The last good answer, if there was one, so the screen can keep showing it. */
    data class Failed<T>(val kind: FailureKind, val last: T?) : Load<T>
    data object SignedOut : Load<Nothing>
}

/**
 * Keeps something fresh: loads once, then again whenever the server says something that matters
 * happened ([wakeOn]), and on a timer as a backstop. Events that arrive together are folded into
 * one load, a failed load is retried soon while the last good answer stays on screen, and a
 * dropped event stream reconnects with a growing pause. A revoked token ends the flow.
 */
fun <T> refreshing(
    events: Flow<ServerEvent>,
    wakeOn: (ServerEvent) -> Boolean,
    pollMs: Long = 60_000,
    retryMs: Long = 5_000,
    debounceMs: Long = 300,
    load: suspend () -> ApiResult<T>,
): Flow<Load<T>> = channelFlow {
    val wake = Channel<Unit>(Channel.CONFLATED)
    val listener = launch {
        var attempt = 0L
        while (isActive) {
            try {
                events.collect { event ->
                    attempt = 0
                    if (wakeOn(event)) wake.trySend(Unit)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                wake.trySend(Unit)
                return@launch
            } catch (e: Exception) {
                // A dropped stream is normal on a phone; fall through to the pause and reconnect.
            }
            attempt += 1
            delay(minOf(retryMs * attempt, 60_000L))
        }
    }

    send(Load.Loading)
    var last: T? = null
    while (true) {
        var wait = pollMs
        when (val result = load()) {
            is ApiResult.Ok -> {
                last = result.value
                send(Load.Ready(result.value))
            }
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) {
                    send(Load.SignedOut)
                    listener.cancel()
                    return@channelFlow
                }
                send(Load.Failed(result.kind, last))
                wait = retryMs
            }
        }
        if (withTimeoutOrNull(wait) { wake.receive() } != null) delay(debounceMs)
    }
}
