package ng.spectra.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

enum class Role { Me, Spectra, Teammate }

enum class SendState { Sent, Sending, Failed }

data class ChatMessage(
    val key: String,
    val id: Long?,
    val role: Role,
    val author: String?,
    val text: String,
    val ts: Long,
    val state: SendState = SendState.Sent,
    /** The task this reply started, so the chat can show it as a live card. */
    val runId: Long? = null,
)

data class ChatState(
    val messages: List<ChatMessage> = emptyList(),
    val loading: Boolean = true,
    val loadFailed: Boolean = false,
    /** A message of his is still being sent, or her reply has not come yet. */
    val waiting: Boolean = false,
    val signedOut: Boolean = false,
    /** What she says she is doing while a reply is on its way ("Looking things up"); null when she has not said. */
    val progress: String? = null,
    /** The reply that arrived live and should be typed in; history is never typed. */
    val reveal: String? = null,
)

class ChatRepository(
    private val gateway: SpectraGateway,
    private val pollMs: Long = 30_000,
    private val debounceMs: Long = 300,
    private val clock: () -> Long = System::currentTimeMillis,
    /** The model he has picked in the message box, read when a message is sent. */
    private val pick: () -> SendPick = { SendPick() },
) {
    fun open(session: Session, channelId: String, scope: CoroutineScope): ChatChannel =
        ChatChannel(gateway, session, channelId, scope, pollMs, debounceMs, clock, pick)
}

/**
 * One channel's messages. The server's messages are never altered; what this phone is still
 * sending is kept apart and shown after them, and dropped when the server reports the same
 * text. New messages arrive on a live event, with a timer as the backstop.
 */
class ChatChannel internal constructor(
    private val gateway: SpectraGateway,
    private val session: Session,
    private val channelId: String,
    private val scope: CoroutineScope,
    private val pollMs: Long,
    private val debounceMs: Long,
    private val clock: () -> Long,
    private val pick: () -> SendPick = { SendPick() },
) {
    private val mutable = MutableStateFlow(ChatState())
    val state: StateFlow<ChatState> = mutable.asStateFlow()

    private val lock = Mutex()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var server = emptyList<ChatMessage>()
    private var pending = emptyList<ChatMessage>()
    private var lastId = 0L
    private var counter = 0
    private var loaded = false
    private var loadFailed = false
    private var signedOut = false
    private var progress: String? = null
    private var reveal: String? = null

    init {
        scope.launch { run() }
    }

    fun send(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        scope.launch {
            val message = lock.withLock {
                ChatMessage("p${counter++}", null, Role.Me, null, clean, clock(), SendState.Sending).also {
                    pending = pending + it
                    publish()
                }
            }
            deliver(message)
        }
    }

    fun retry(key: String) {
        scope.launch {
            val message = lock.withLock {
                val failed = pending.firstOrNull { it.key == key && it.state == SendState.Failed } ?: return@withLock null
                failed.copy(state = SendState.Sending).also { again ->
                    pending = pending.map { if (it.key == key) again else it }
                    publish()
                }
            } ?: return@launch
            deliver(message)
        }
    }

    private suspend fun deliver(message: ChatMessage) {
        when (val result = gateway.send(session, channelId, message.text, pick())) {
            is ApiResult.Ok -> wake.trySend(Unit)
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) return signOut()
                lock.withLock {
                    pending = pending.map { if (it.key == message.key) it.copy(state = SendState.Failed) else it }
                    publish()
                }
            }
        }
    }

    private suspend fun run() = coroutineScope {
        launch { listen() }
        load()
        while (true) {
            if (withTimeoutOrNull(pollMs) { wake.receive() } != null) delay(debounceMs)
            if (loaded) refresh() else load()
        }
    }

    private suspend fun load() {
        when (val result = gateway.messages(session, channelId, limit = 50)) {
            is ApiResult.Ok -> {
                lock.withLock {
                    server = result.value.items.map(::toMessage)
                    lastId = result.value.items.lastOrNull()?.id ?: 0
                    loaded = true
                    loadFailed = false
                    publish()
                }
                announceRead()
            }
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) return signOut()
                lock.withLock {
                    loadFailed = true
                    publish()
                }
            }
        }
    }

    private suspend fun refresh() {
        while (true) {
            val result = gateway.messages(session, channelId, afterId = lastId, limit = 50)
            if (result is ApiResult.Failed) {
                if (result.kind == FailureKind.Unauthorized) signOut()
                return
            }
            val page = (result as ApiResult.Ok).value
            if (page.items.isEmpty()) return
            val fresh = page.items.map(::toMessage)
            lock.withLock {
                server = server + fresh
                lastId = page.items.last().id
                pending = dropMatched(pending, fresh)
                fresh.lastOrNull { it.role != Role.Me }?.let {
                    progress = null
                    reveal = it.key
                }
                publish()
            }
            if (fresh.any { it.role != Role.Me }) announceRead()
            if (!page.hasMore) return
        }
    }

    private fun dropMatched(waiting: List<ChatMessage>, fresh: List<ChatMessage>): List<ChatMessage> {
        var left = waiting
        for (mine in fresh.filter { it.role == Role.Me }) {
            val match = left.firstOrNull { it.state == SendState.Sending && it.text == mine.text } ?: continue
            left = left - match
        }
        return left
    }

    private fun announceRead() {
        val through = lastId
        if (through > 0) scope.launch { gateway.markRead(session, channelId, through) }
    }

    private suspend fun listen() {
        var attempt = 0L
        while (currentCoroutineContext().isActive) {
            try {
                gateway.events(session).collect { event ->
                    attempt = 0
                    val update = progressUpdate(event)
                    if (update != null) {
                        lock.withLock {
                            progress = update.label
                            publish()
                        }
                    } else if (isForThisChannel(event)) {
                        wake.trySend(Unit)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                wake.trySend(Unit)
                return
            } catch (e: Exception) {
                // A dropped stream is normal on a phone; pause and reconnect.
            }
            attempt += 1
            delay(minOf(5_000L * attempt, 60_000L))
        }
    }

    private class ProgressUpdate(val label: String?)

    /** A "channel_progress" event for this channel, or null for anything else. */
    private fun progressUpdate(event: ServerEvent): ProgressUpdate? {
        if (event.type != "channel_progress") return null
        val body = runCatching { Json.parseToJsonElement(event.data).jsonObject }.getOrNull() ?: return null
        if (body["channelId"]?.jsonPrimitive?.content != channelId) return null
        return ProgressUpdate(body["label"]?.jsonPrimitive?.contentOrNull)
    }

    private fun isForThisChannel(event: ServerEvent): Boolean {
        if (event.type != "channel_message") return false
        val id = runCatching { Json.parseToJsonElement(event.data).jsonObject["channelId"]?.jsonPrimitive?.content }.getOrNull()
        return id == channelId
    }

    private suspend fun signOut() {
        lock.withLock {
            signedOut = true
            publish()
        }
    }

    private fun toMessage(dto: MessageDto) = ChatMessage(
        key = "s${dto.id}",
        id = dto.id,
        role = when (dto.role) {
            "user" -> Role.Me
            "agent" -> Role.Teammate
            else -> Role.Spectra
        },
        author = dto.agent,
        text = dto.text,
        ts = dto.ts,
        runId = dto.runId,
    )

    private fun publish() {
        val waiting = pending.any { it.state == SendState.Sending } || server.lastOrNull()?.role == Role.Me
        mutable.value = ChatState(
            messages = server + pending,
            loading = !loaded && !loadFailed,
            loadFailed = loadFailed,
            waiting = waiting,
            signedOut = signedOut,
            progress = progress.takeIf { waiting },
            reveal = reveal,
        )
    }
}
