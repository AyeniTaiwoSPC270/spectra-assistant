package ng.spectra.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

sealed interface HomeLoad {
    data object Loading : HomeLoad
    data class Ready(val home: HomeResponse) : HomeLoad

    /** The last good answer, if there was one, so the screen can keep showing it. */
    data class Failed(val kind: FailureKind, val last: HomeResponse?) : HomeLoad
    data object SignedOut : HomeLoad
}

/**
 * Keeps Home fresh: loads once, then again when the server says something happened,
 * and on a timer as a backstop. Events that arrive together are folded into one load.
 */
class HomeRepository(
    private val gateway: SpectraGateway,
    private val pollMs: Long = 60_000,
    private val retryMs: Long = 5_000,
    private val debounceMs: Long = 300,
) {
    fun observe(session: Session): Flow<HomeLoad> = channelFlow {
        val wake = Channel<Unit>(Channel.CONFLATED)
        val listener = launch {
            var attempt = 0L
            while (isActive) {
                try {
                    gateway.events(session).collect { event ->
                        attempt = 0
                        if (event.type != "ready") wake.trySend(Unit)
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

        send(HomeLoad.Loading)
        var last: HomeResponse? = null
        while (true) {
            var wait = pollMs
            when (val result = gateway.home(session)) {
                is ApiResult.Ok -> {
                    last = result.value
                    send(HomeLoad.Ready(result.value))
                }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) {
                        send(HomeLoad.SignedOut)
                        listener.cancel()
                        return@channelFlow
                    }
                    send(HomeLoad.Failed(result.kind, last))
                    wait = retryMs
                }
            }
            if (withTimeoutOrNull(wait) { wake.receive() } != null) delay(debounceMs)
        }
    }
}
