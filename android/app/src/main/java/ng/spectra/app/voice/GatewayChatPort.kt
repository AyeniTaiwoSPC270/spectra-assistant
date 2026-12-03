package ng.spectra.app.voice

import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.Session
import ng.spectra.app.data.SpectraGateway

/** The chat as the voice session sees it: send a line, then watch for her next answer. */
class GatewayChatPort(
    private val gateway: SpectraGateway,
    private val session: () -> Session?,
    private val pollMs: Long = 1_500,
) : ChatPort {
    override suspend fun newestId(channelId: String): Long {
        val current = session() ?: return 0
        return (gateway.messages(current, channelId, limit = 1) as? ApiResult.Ok)?.value?.items?.lastOrNull()?.id ?: 0
    }

    override suspend fun send(channelId: String, text: String): Boolean {
        val current = session() ?: return false
        return gateway.send(current, channelId, text) is ApiResult.Ok
    }

    override suspend fun awaitReply(channelId: String, afterId: Long, timeoutMs: Long): String? {
        val current = session() ?: return null
        var seen = afterId
        return withTimeoutOrNull(timeoutMs) {
            var found: String? = null
            while (found == null) {
                delay(pollMs)
                val page = (gateway.messages(current, channelId, afterId = seen, limit = 20) as? ApiResult.Ok)?.value ?: continue
                page.items.maxOfOrNull { it.id }?.let { seen = maxOf(seen, it) }
                // Only her own words are read aloud: not his message, not a teammate's report.
                found = page.items.firstOrNull { it.role == "assistant" }?.text
            }
            found
        }
    }
}
