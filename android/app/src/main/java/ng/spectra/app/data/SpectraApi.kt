package ng.spectra.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit

enum class FailureKind { Unreachable, Unauthorized, Rejected, Locked, Server, Malformed }

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Failed(val kind: FailureKind, val message: String, val code: String? = null) : ApiResult<Nothing>
}

/** Thrown into the event stream when the server no longer accepts this phone's token. */
class UnauthorizedException : IOException("This phone is no longer paired.")

interface SpectraGateway {
    suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse>
    suspend fun home(session: Session): ApiResult<HomeResponse>
    fun events(session: Session): Flow<ServerEvent>
    suspend fun messages(session: Session, channelId: String, beforeId: Long? = null, afterId: Long? = null, limit: Int = 50): ApiResult<MessagesResponse>
    suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse>
    suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated>
    suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit>
    suspend fun teammates(session: Session): ApiResult<List<AgentDto>>
}

class SpectraApi(
    private val http: OkHttpClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : SpectraGateway {
    /** The live stream never times out on reads; the server sends a keep-alive every 25 seconds. */
    private val streamClient = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        val body = json.encodeToString(PairRequest.serializer(), PairRequest(code, deviceName)).toRequestBody(JSON)
        val request = Request.Builder().url("$baseUrl/api/pair").post(body).build()
        return execute(request) { json.decodeFromString(PairResponse.serializer(), it) }
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/app/home")
            .header("Authorization", "Bearer ${session.token}")
            .build()
        return execute(request) { json.decodeFromString(HomeResponse.serializer(), it) }
    }

    private fun authed(session: Session, path: String, build: (okhttp3.HttpUrl.Builder) -> Unit = {}): Request.Builder {
        val url = "${session.baseUrl}$path".toHttpUrl().newBuilder().also(build).build()
        return Request.Builder().url(url).header("Authorization", "Bearer ${session.token}")
    }

    override suspend fun messages(session: Session, channelId: String, beforeId: Long?, afterId: Long?, limit: Int): ApiResult<MessagesResponse> {
        val request = authed(session, "/api/app/channels/$channelId/messages") { url ->
            url.addQueryParameter("limit", limit.toString())
            beforeId?.let { url.addQueryParameter("beforeId", it.toString()) }
            afterId?.let { url.addQueryParameter("afterId", it.toString()) }
        }.build()
        return execute(request) { json.decodeFromString(MessagesResponse.serializer(), it) }
    }

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> {
        val body = json.encodeToString(SendRequest.serializer(), SendRequest(text)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels/$channelId/messages").post(body).build()
        return execute(request) { json.decodeFromString(SendResponse.serializer(), it) }
    }

    override suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated> {
        val body = json.encodeToString(CreateChannelRequest.serializer(), CreateChannelRequest(name, agent)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels").post(body).build()
        return execute(request) { json.decodeFromString(ChannelCreated.serializer(), it) }
    }

    override suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit> {
        val body = json.encodeToString(ReadRequest.serializer(), ReadRequest(through)).toRequestBody(JSON)
        val request = authed(session, "/api/app/channels/$channelId/read").post(body).build()
        return execute(request) { }
    }

    override suspend fun teammates(session: Session): ApiResult<List<AgentDto>> {
        val request = authed(session, "/api/agents").build()
        return execute(request) { json.decodeFromString(AgentsResponse.serializer(), it).items }
    }

    override fun events(session: Session): Flow<ServerEvent> = callbackFlow {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/events")
            .header("Authorization", "Bearer ${session.token}")
            .header("Accept", "text/event-stream")
            .build()
        val source = EventSources.createFactory(streamClient).newEventSource(
            request,
            object : EventSourceListener() {
                override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                    trySend(ServerEvent(type ?: "message", data))
                }

                override fun onClosed(eventSource: EventSource) {
                    close()
                }

                override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                    close(if (response?.code == 401) UnauthorizedException() else t ?: IOException("The event stream closed (${response?.code})."))
                }
            },
        )
        awaitClose { source.cancel() }
    }

    /**
     * The whole request runs on the I/O dispatcher. A coroutine resumes on the thread that called
     * it, which for a screen is the main thread, and Android forbids reading a response body there:
     * a small answer arrives already buffered and hides it, a larger one crashes the app.
     */
    private suspend fun <T> execute(request: Request, parse: (String) -> T): ApiResult<T> = withContext(Dispatchers.IO) {
        val (status, text) = try {
            http.newCall(request).await().use { it.code to it.body?.string().orEmpty() }
        } catch (e: IOException) {
            return@withContext ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        }
        if (status in 200..299) {
            return@withContext try {
                ApiResult.Ok(parse(text))
            } catch (e: IllegalArgumentException) {
                ApiResult.Failed(FailureKind.Malformed, "That did not look like an answer from Spectra.")
            }
        }
        val error = runCatching { json.decodeFromString(ErrorEnvelope.serializer(), text).error }.getOrNull()
        val message = error?.message?.takeIf { it.isNotBlank() } ?: "The server answered $status."
        val kind = when {
            status == 401 && request.url.encodedPath == "/api/pair" -> FailureKind.Rejected
            status == 401 -> FailureKind.Unauthorized
            status == 429 -> FailureKind.Locked
            status in 500..599 -> FailureKind.Server
            else -> FailureKind.Rejected
        }
        ApiResult.Failed(kind, message, error?.code)
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
