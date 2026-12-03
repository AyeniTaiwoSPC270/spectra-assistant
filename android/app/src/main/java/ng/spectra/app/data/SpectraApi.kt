package ng.spectra.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import okhttp3.HttpUrl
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
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

enum class FailureKind { Unreachable, Unauthorized, Rejected, Locked, Server, Malformed }

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Failed(val kind: FailureKind, val message: String, val code: String? = null) : ApiResult<Nothing>
}

/** Thrown into the event stream when the server no longer accepts this phone's token. */
class UnauthorizedException : IOException("This phone is no longer paired.")

private fun <T, R> ApiResult<T>.map(transform: (T) -> R): ApiResult<R> = when (this) {
    is ApiResult.Ok -> ApiResult.Ok(transform(value))
    is ApiResult.Failed -> this
}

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
) : SpectraGateway, NoticeGateway, WorkGateway, TeamGateway, MemoryGateway, BriefGateway, VoiceGateway, ShareGateway, PhoneGateway {
    /** The live stream never times out on reads; the server sends a keep-alive every 25 seconds. */
    private val streamClient = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    /** Request bodies leave null fields out: the server's schemas are strict and a null is not a missing field. */
    private val writer = Json { explicitNulls = false; encodeDefaults = true }

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        val body = json.encodeToString(PairRequest.serializer(), PairRequest(code, deviceName)).toRequestBody(JSON)
        val request = Request.Builder().url("$baseUrl/api/pair").post(body).build()
        return execute(request) { json.decodeFromString(PairResponse.serializer(), it) }
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> =
        read(session, "/api/app/home", HomeResponse.serializer())

    private fun authed(session: Session, path: String, build: (HttpUrl.Builder) -> Unit = {}): Request.Builder {
        val url = "${session.baseUrl}$path".toHttpUrl().newBuilder().also(build).build()
        return Request.Builder().url(url).header("Authorization", "Bearer ${session.token}")
    }

    private suspend fun <T> read(
        session: Session,
        path: String,
        serializer: KSerializer<T>,
        query: (HttpUrl.Builder) -> Unit = {},
    ): ApiResult<T> = execute(authed(session, path, query).build()) { json.decodeFromString(serializer, it) }

    private suspend fun <T> write(
        session: Session,
        method: String,
        path: String,
        body: String?,
        serializer: KSerializer<T>,
    ): ApiResult<T> = execute(authed(session, path).method(method, body?.toRequestBody(JSON)).build()) { json.decodeFromString(serializer, it) }

    /** A write whose answer we do not need: any 2xx, with or without a body, is success. */
    private suspend fun unit(session: Session, method: String, path: String, body: String? = null): ApiResult<Unit> =
        execute(authed(session, path).method(method, body?.toRequestBody(JSON)).build()) { }

    override suspend fun messages(session: Session, channelId: String, beforeId: Long?, afterId: Long?, limit: Int): ApiResult<MessagesResponse> =
        read(session, "/api/app/channels/$channelId/messages", MessagesResponse.serializer()) { url ->
            url.addQueryParameter("limit", limit.toString())
            beforeId?.let { url.addQueryParameter("beforeId", it.toString()) }
            afterId?.let { url.addQueryParameter("afterId", it.toString()) }
        }

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> =
        write(session, "POST", "/api/app/channels/$channelId/messages", json.encodeToString(SendRequest.serializer(), SendRequest(text)), SendResponse.serializer())

    override suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated> =
        write(
            session,
            "POST",
            "/api/app/channels",
            json.encodeToString(CreateChannelRequest.serializer(), CreateChannelRequest(name, agent)),
            ChannelCreated.serializer(),
        )

    override suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit> =
        unit(session, "POST", "/api/app/channels/$channelId/read", json.encodeToString(ReadRequest.serializer(), ReadRequest(through)))

    override suspend fun teammates(session: Session): ApiResult<List<AgentDto>> =
        read(session, "/api/agents", AgentsResponse.serializer()).map { it.items }

    // --- notices ---

    override suspend fun notices(session: Session, after: Long): ApiResult<NoticesResponse> =
        read(session, "/api/app/notices", NoticesResponse.serializer()) { it.addQueryParameter("after", after.toString()) }

    // --- her work ---

    override suspend fun timeline(session: Session, since: Long?): ApiResult<TimelineResponse> =
        read(session, "/api/app/timeline", TimelineResponse.serializer()) { url -> since?.let { url.addQueryParameter("since", it.toString()) } }

    override suspend fun runs(session: Session): ApiResult<List<RunCardDto>> =
        read(session, "/api/app/runs", RunsResponse.serializer()).map { it.items }

    override suspend fun run(session: Session, id: Long): ApiResult<RunDetailResponse> =
        read(session, "/api/app/runs/$id", RunDetailResponse.serializer())

    override suspend fun approvals(session: Session): ApiResult<List<ApprovalDto>> =
        read(session, "/api/app/approvals", ApprovalsResponse.serializer()).map { it.items }

    override suspend fun startRun(session: Session, goal: String, reviewPlan: Boolean): ApiResult<StartRunResponse> =
        write(
            session,
            "POST",
            "/api/app/runs",
            writer.encodeToString(StartRunRequest.serializer(), StartRunRequest(reviewPlan = reviewPlan, goal = goal)),
            StartRunResponse.serializer(),
        )

    override suspend fun goAhead(session: Session, runId: Long): ApiResult<Unit> = unit(session, "POST", "/api/app/runs/$runId/go", "{}")

    override suspend fun changePlan(session: Session, runId: Long, note: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/runs/$runId/change", writer.encodeToString(ChangePlanRequest.serializer(), ChangePlanRequest(note)))

    override suspend fun pause(session: Session, runId: Long): ApiResult<Unit> = unit(session, "POST", "/api/runs/$runId/pause", "{}")

    override suspend fun resume(session: Session, runId: Long): ApiResult<Unit> = unit(session, "POST", "/api/runs/$runId/resume", "{}")

    override suspend fun stop(session: Session, runId: Long): ApiResult<Unit> = unit(session, "POST", "/api/runs/$runId/cancel", "{}")

    override suspend fun decide(session: Session, approval: ApprovalDto, approve: Boolean): ApiResult<Unit> {
        val verb = if (approve) "approve" else "reject"
        return when (approval.kind) {
            // A plan is judged as a whole: yes starts it, no stops the task.
            "plan" -> if (approve) goAhead(session, approval.id) else stop(session, approval.runId ?: approval.id)
            "action" -> unit(session, "POST", "/api/run-actions/${approval.id}/$verb", "{}")
            "message" -> unit(session, "POST", "/api/pending-actions/${approval.id}/$verb", "{}")
            else -> ApiResult.Failed(FailureKind.Rejected, "I do not know how to decide that.")
        }
    }

    // --- the team ---

    override suspend fun team(session: Session): ApiResult<TeamResponse> = read(session, "/api/app/team", TeamResponse.serializer())

    override suspend fun createTeammate(session: Session, write: TeammateWrite): ApiResult<Unit> =
        unit(session, "POST", "/api/app/team", writer.encodeToString(TeammateWrite.serializer(), write))

    override suspend fun updateTeammate(session: Session, name: String, write: TeammateWrite): ApiResult<Unit> =
        unit(session, "PATCH", "/api/app/team/$name", writer.encodeToString(TeammateWrite.serializer(), write))

    override suspend fun dropTeammate(session: Session, name: String): ApiResult<Unit> = unit(session, "DELETE", "/api/app/team/$name")

    // --- memory ---

    override suspend fun memory(session: Session): ApiResult<MemoryResponse> = read(session, "/api/app/memory", MemoryResponse.serializer())

    override suspend fun editMemory(session: Session, id: Long, content: String): ApiResult<Unit> =
        unit(session, "PATCH", "/api/memories/$id", writer.encodeToString(MemoryEdit.serializer(), MemoryEdit(content)))

    override suspend fun forgetMemory(session: Session, id: Long): ApiResult<Unit> = unit(session, "DELETE", "/api/memories/$id")

    override suspend fun forgetAuto(session: Session): ApiResult<Int> =
        execute(authed(session, "/api/app/memory") { it.addQueryParameter("source", "auto") }.delete().build()) {
            json.decodeFromString(DeletedCount.serializer(), it).deleted
        }

    override suspend fun forgetLesson(session: Session, id: Long): ApiResult<Unit> = unit(session, "DELETE", "/api/app/memory/lessons/$id")

    // --- the morning brief ---

    override suspend fun brief(session: Session): ApiResult<BriefDto> = read(session, "/api/app/brief", BriefDto.serializer())

    override suspend fun setMuted(session: Session, key: String, mute: Boolean): ApiResult<Unit> =
        unit(session, "POST", "/api/app/brief/${if (mute) "mute" else "unmute"}", writer.encodeToString(MuteRequest.serializer(), MuteRequest(key)))

    // --- voice ---

    override suspend fun transcribe(session: Session, audio: ByteArray, mime: String): ApiResult<TranscribeResponse> =
        execute(authed(session, "/api/app/voice/transcribe").post(audio.toRequestBody(mime.toMediaType())).build()) {
            json.decodeFromString(TranscribeResponse.serializer(), it)
        }

    override suspend fun say(session: Session, text: String): ApiResult<SpokenAudio> {
        val spoken = write(session, "POST", "/api/voice", writer.encodeToString(VoiceText.serializer(), VoiceText(text)), VoiceUrl.serializer())
        val url = when (spoken) {
            is ApiResult.Ok -> spoken.value.url
            is ApiResult.Failed -> return spoken
        }
        val request = Request.Builder().url("${session.baseUrl}$url").header("Authorization", "Bearer ${session.token}").build()
        return executeRaw(request) { it }.map { SpokenAudio(it, url.substringAfterLast('.', "mp3")) }
    }

    // --- share ---

    override suspend fun shareText(session: Session, channel: String, text: String?, url: String?, title: String?, note: String?): ApiResult<Unit> =
        unit(session, "POST", "/api/app/share", writer.encodeToString(ShareTextRequest.serializer(), ShareTextRequest(channel, text, url, title, note)))

    override suspend fun shareFile(session: Session, channel: String, name: String, mime: String, bytes: ByteArray, note: String?): ApiResult<Unit> {
        // The server decodes these as URL components, which write a space as %20 (not the + a form uses).
        fun header(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        val builder = authed(session, "/api/app/share")
            .header("X-Share-Name", header(name))
            .header("X-Share-Channel", header(channel))
        if (!note.isNullOrBlank()) builder.header("X-Share-Note", header(note))
        return execute(builder.post(bytes.toRequestBody(mime.toMediaType())).build()) { }
    }

    // --- her phone ---

    override suspend fun phoneRequests(session: Session): ApiResult<List<PhoneRequestDto>> =
        read(session, "/api/app/phone/requests", PhoneRequestsResponse.serializer()).map { it.items }

    override suspend fun answerPhone(session: Session, id: Long, answered: Boolean, result: JsonElement?): ApiResult<Unit> =
        unit(
            session,
            "POST",
            "/api/app/phone/requests/$id/answer",
            writer.encodeToString(PhoneAnswer.serializer(), PhoneAnswer(if (answered) "answered" else "denied", if (answered) result else null)),
        )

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

    private suspend fun <T> execute(request: Request, parse: (String) -> T): ApiResult<T> = executeRaw(request) { parse(it.decodeToString()) }

    /**
     * The whole request runs on the I/O dispatcher. A coroutine resumes on the thread that called
     * it, which for a screen is the main thread, and Android forbids reading a response body there:
     * a small answer arrives already buffered and hides it, a larger one crashes the app.
     */
    private suspend fun <T> executeRaw(request: Request, parse: (ByteArray) -> T): ApiResult<T> = withContext(Dispatchers.IO) {
        val (status, bytes) = try {
            http.newCall(request).await().use { it.code to (it.body?.bytes() ?: ByteArray(0)) }
        } catch (e: IOException) {
            return@withContext ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        }
        if (status in 200..299) {
            return@withContext try {
                ApiResult.Ok(parse(bytes))
            } catch (e: IllegalArgumentException) {
                ApiResult.Failed(FailureKind.Malformed, "That did not look like an answer from Spectra.")
            }
        }
        val error = runCatching { json.decodeFromString(ErrorEnvelope.serializer(), bytes.decodeToString()).error }.getOrNull()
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
