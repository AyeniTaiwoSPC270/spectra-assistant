package ng.spectra.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow

/** A gateway whose answers are scripted. The last scripted home answer repeats. Messages live in [pages], keyed by channel id. */
class FakeGateway(
    var pairResult: ApiResult<PairResponse> = ApiResult.Failed(FailureKind.Rejected, "not scripted"),
    private val homeScript: List<ApiResult<HomeResponse>> = emptyList(),
) : SpectraGateway {
    val pairCalls = mutableListOf<Triple<String, String, String>>()
    var homeCalls = 0
        private set
    val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    /** When set, the event stream fails with this as soon as it is collected. */
    var eventsFailure: Throwable? = null

    val pages = mutableMapOf<String, MutableList<MessageDto>>()
    var messagesCalls = 0
        private set
    var messagesFailure: ApiResult.Failed? = null
    val sent = mutableListOf<Pair<String, String>>()
    var sendResult: ApiResult<SendResponse> = ApiResult.Ok(SendResponse(true, null))
    var onSend: ((String, String) -> Unit)? = null
    val reads = mutableListOf<Pair<String, Long>>()
    var createResult: ApiResult<ChannelCreated> = ApiResult.Ok(ChannelCreated(1, "jobs", null))
    val created = mutableListOf<Pair<String, String?>>()
    var teammatesResult: ApiResult<List<AgentDto>> = ApiResult.Ok(emptyList())

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        pairCalls += Triple(baseUrl, code, deviceName)
        return pairResult
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val answer = homeScript[minOf(homeCalls, homeScript.lastIndex)]
        homeCalls += 1
        return answer
    }

    override fun events(session: Session): Flow<ServerEvent> = flow {
        eventsFailure?.let { throw it }
        emitAll(bus)
    }

    override suspend fun messages(session: Session, channelId: String, beforeId: Long?, afterId: Long?, limit: Int): ApiResult<MessagesResponse> {
        messagesCalls += 1
        messagesFailure?.let { return it }
        val all = pages[channelId].orEmpty().sortedBy { it.id }
        val items = if (afterId != null) all.filter { it.id > afterId }.take(limit) else all.filter { it.id < (beforeId ?: Long.MAX_VALUE) }.takeLast(limit)
        return ApiResult.Ok(MessagesResponse(items, items.size == limit))
    }

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> {
        sent += channelId to text
        onSend?.invoke(channelId, text)
        return sendResult
    }

    override suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated> {
        created += name to agent
        return createResult
    }

    override suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit> {
        reads += channelId to through
        return ApiResult.Ok(Unit)
    }

    override suspend fun teammates(session: Session): ApiResult<List<AgentDto>> = teammatesResult
}
