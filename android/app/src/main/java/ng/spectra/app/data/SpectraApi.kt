package ng.spectra.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import okhttp3.Headers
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

    /** The same, with the model he picked in the message box. A gateway that does not know models sends it plainly. */
    suspend fun send(session: Session, channelId: String, text: String, pick: SendPick): ApiResult<SendResponse> = send(session, channelId, text)
    suspend fun createChannel(session: Session, name: String, agent: String?): ApiResult<ChannelCreated>
    suspend fun markRead(session: Session, channelId: String, through: Long): ApiResult<Unit>
    suspend fun teammates(session: Session): ApiResult<List<AgentDto>>
}

class SpectraApi(
    private val http: OkHttpClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : SpectraGateway, NoticeGateway, WorkGateway, TeamGateway, MemoryGateway, BriefGateway, VoiceGateway, ShareGateway, PhoneGateway,
    ControlGateway, LibraryGateway, FeedGateway, ComputerGateway, RoutinesGateway, AgentGateway, CodeGateway, StudyGateway, PrimaryChannelGateway, TasteGateway, ModelUsageGateway, ModelPickGateway, ProviderUsageGateway, AlarmEventGateway, ChatsGateway {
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

    override suspend fun send(session: Session, channelId: String, text: String): ApiResult<SendResponse> = send(session, channelId, text, SendPick())

    override suspend fun send(session: Session, channelId: String, text: String, pick: SendPick): ApiResult<SendResponse> =
        write(session, "POST", "/api/app/channels/$channelId/messages", writer.encodeToString(SendRequest.serializer(), SendRequest(text, pick.model, pick.effort)), SendResponse.serializer())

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

    // --- chats ---

    override suspend fun chats(session: Session, query: String): ApiResult<List<ChatSummaryDto>> =
        read(session, "/api/app/chats", ChatsResponse.serializer()) { url ->
            if (query.isNotBlank()) url.addQueryParameter("q", query.trim().take(200))
        }.map { it.items }

    override suspend fun createChat(session: Session, incognito: Boolean): ApiResult<ChatCreatedDto> =
        write(session, "POST", "/api/app/chats", writer.encodeToString(CreateChatRequest.serializer(), CreateChatRequest(incognito)), ChatCreatedDto.serializer())

    override suspend fun renameChat(session: Session, id: String, title: String): ApiResult<ChatPatchedDto> =
        write(session, "PATCH", "/api/app/chats/${URLEncoder.encode(id, "UTF-8")}", writer.encodeToString(PatchChatRequest.serializer(), PatchChatRequest(title = title)), ChatPatchedDto.serializer())

    override suspend fun pinChat(session: Session, id: String, pinned: Boolean): ApiResult<ChatPatchedDto> =
        write(session, "PATCH", "/api/app/chats/${URLEncoder.encode(id, "UTF-8")}", writer.encodeToString(PatchChatRequest.serializer(), PatchChatRequest(pinned = pinned)), ChatPatchedDto.serializer())

    override suspend fun deleteChat(session: Session, id: String): ApiResult<Unit> =
        unit(session, "DELETE", "/api/app/chats/${URLEncoder.encode(id, "UTF-8")}")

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

    // --- coding sessions ---

    override suspend fun codeRepos(session: Session): ApiResult<List<RepoDto>> =
        read(session, "/api/code/repos", ReposResponse.serializer()).map { it.items }

    override suspend fun codeSessions(session: Session): ApiResult<List<CodeSessionDto>> =
        read(session, "/api/code/sessions", CodeSessionsResponse.serializer()).map { it.items }

    override suspend fun startCode(session: Session, repo: String, goal: String, mode: String): ApiResult<CodeStarted> =
        write(session, "POST", "/api/code/sessions", writer.encodeToString(CodeStartWrite.serializer(), CodeStartWrite(repo, goal, mode)), CodeStarted.serializer())

    override suspend fun codeSession(session: Session, id: Long): ApiResult<CodeSessionDetail> =
        read(session, "/api/code/sessions/$id", CodeSessionDetail.serializer())

    override suspend fun codeDiff(session: Session, id: Long): ApiResult<CodeDiffDto> =
        read(session, "/api/code/sessions/$id/diff", CodeDiffDto.serializer())

    override suspend fun stopCode(session: Session, id: Long): ApiResult<Unit> = unit(session, "POST", "/api/code/sessions/$id/stop", "{}")

    override suspend fun setCodeMode(session: Session, id: Long, mode: String): ApiResult<Unit> =
        unit(session, "POST", "/api/code/sessions/$id/mode", writer.encodeToString(CodeModeWrite.serializer(), CodeModeWrite(mode)))

    override suspend fun decideCode(session: Session, approvalId: Long, allow: Boolean): ApiResult<Unit> =
        unit(session, "POST", "/api/code/approvals/$approvalId", writer.encodeToString(CodeAllowWrite.serializer(), CodeAllowWrite(allow)))

    // --- control: rules, apps, pause, reset, activity ---

    override suspend fun rules(session: Session): ApiResult<RulesResponse> = read(session, "/api/app/rules", RulesResponse.serializer())

    override suspend fun setRule(session: Session, actionClass: String, mode: String): ApiResult<Unit> =
        unit(session, "PUT", "/api/app/rules/$actionClass", writer.encodeToString(RuleWrite.serializer(), RuleWrite(mode)))

    override suspend fun apps(session: Session): ApiResult<AppsResponse> = read(session, "/api/app/apps", AppsResponse.serializer())

    /** An app id may hold a colon (mcp:files); it travels as one encoded path segment. */
    override suspend fun setCeiling(session: Session, appId: String, ceiling: String): ApiResult<Unit> =
        unit(session, "PUT", "/api/app/apps/${appId.replace(":", "%3A")}/ceiling", writer.encodeToString(CeilingWrite.serializer(), CeilingWrite(ceiling)))

    override suspend fun saveToken(session: Session, provider: String, token: String): ApiResult<Unit> =
        unit(session, "PUT", "/api/connections/$provider", writer.encodeToString(TokenWrite.serializer(), TokenWrite(token)))

    override suspend fun removeConnection(session: Session, provider: String): ApiResult<Unit> = unit(session, "DELETE", "/api/connections/$provider")

    override suspend fun pause(session: Session): ApiResult<PauseResponse> = read(session, "/api/app/pause", PauseResponse.serializer())

    override suspend fun setPaused(session: Session, paused: Boolean): ApiResult<PauseResponse> =
        write(session, "POST", "/api/app/pause", writer.encodeToString(PauseWrite.serializer(), PauseWrite(paused)), PauseResponse.serializer())

    override suspend fun resetPreview(session: Session, level: String): ApiResult<ResetPreview> =
        read(session, "/api/app/reset/preview", ResetPreview.serializer()) { it.addQueryParameter("level", level) }

    override suspend fun reset(session: Session, level: String): ApiResult<ResetResult> =
        write(session, "POST", "/api/app/reset", writer.encodeToString(ResetWrite.serializer(), ResetWrite(level, true)), ResetResult.serializer())

    override suspend fun activity(session: Session, before: Long?): ApiResult<ActivityResponse> =
        read(session, "/api/app/activity", ActivityResponse.serializer()) { url -> before?.let { url.addQueryParameter("before", it.toString()) } }

    // --- library ---

    override suspend fun library(session: Session, kind: String?, before: Long?): ApiResult<LibraryResponse> =
        read(session, "/api/app/library", LibraryResponse.serializer()) { url ->
            kind?.let { url.addQueryParameter("kind", it) }
            before?.let { url.addQueryParameter("before", it.toString()) }
        }

    override suspend fun deleteItem(session: Session, id: Long): ApiResult<Unit> = unit(session, "DELETE", "/api/app/library/$id")

    override suspend fun fileBytes(session: Session, fileId: String): ApiResult<ByteArray> =
        executeRaw(authed(session, "/api/app/files/$fileId").build()) { it }

    // --- feed and ideas ---

    override suspend fun feed(session: Session): ApiResult<FeedResponse> = read(session, "/api/app/feed", FeedResponse.serializer())

    override suspend fun vote(session: Session, id: Long, up: Boolean): ApiResult<Unit> =
        unit(session, "POST", "/api/app/feed/$id/vote", writer.encodeToString(FeedVote.serializer(), FeedVote(if (up) "up" else "down")))

    override suspend fun startIdea(session: Session, id: Long): ApiResult<Long> =
        write(session, "POST", "/api/app/feed/$id/start", "{}", StartedIdea.serializer()).map { it.runId }

    override suspend fun dismiss(session: Session, id: Long): ApiResult<Unit> = unit(session, "POST", "/api/app/feed/$id/dismiss", "{}")

    override suspend fun refresh(session: Session): ApiResult<Int> =
        write(session, "POST", "/api/app/feed/refresh", "{}", RefreshResult.serializer()).map { it.added }

    override suspend fun setEnabled(session: Session, enabled: Boolean): ApiResult<Unit> =
        unit(session, "PUT", "/api/app/feed/settings", writer.encodeToString(FeedSwitch.serializer(), FeedSwitch(enabled)))

    // --- her computer ---

    override suspend fun computer(session: Session): ApiResult<ComputerStateDto> = read(session, "/api/app/computer", ComputerStateDto.serializer())

    override suspend fun screenshot(session: Session): ApiResult<ComputerShot> =
        executeFull(authed(session, "/api/app/computer/screenshot").build()) { bytes, headers ->
            ComputerShot(bytes, headers["X-Shot-Age-Seconds"]?.toIntOrNull() ?: 0)
        }

    override suspend fun control(session: Session): ApiResult<ControlResponse> =
        write(session, "POST", "/api/app/computer/control", "{}", ControlResponse.serializer())

    override suspend fun release(session: Session): ApiResult<Unit> = unit(session, "POST", "/api/app/computer/release", "{}")

    override suspend fun teachStart(session: Session): ApiResult<Unit> = unit(session, "POST", "/api/app/computer/teach/start", "{}")

    override suspend fun teachStop(session: Session, name: String): ApiResult<TeachResult> =
        write(session, "POST", "/api/app/computer/teach/stop", writer.encodeToString(TeachStop.serializer(), TeachStop(name)), TeachResult.serializer())

    // --- routines ---

    override suspend fun routines(session: Session): ApiResult<RoutinesResponse> = read(session, "/api/app/routines", RoutinesResponse.serializer())

    override suspend fun routineAction(session: Session, id: Long, action: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/routines/$id/$action", "{}")

    override suspend fun runRoutine(session: Session, id: Long): ApiResult<Long> =
        write(session, "POST", "/api/app/routines/$id/run", "{}", RoutineStarted.serializer()).map { it.runId }

    override suspend fun deleteRoutine(session: Session, id: Long): ApiResult<Unit> = unit(session, "DELETE", "/api/app/routines/$id")

    // --- where she starts things ---

    override suspend fun alarmEvent(session: Session, write: AlarmEventWrite): ApiResult<Unit> =
        unit(session, "POST", "/api/app/alarm-events", writer.encodeToString(AlarmEventWrite.serializer(), write))

    override suspend fun taste(session: Session): ApiResult<TasteResponse> = read(session, "/api/app/taste", TasteResponse.serializer())

    override suspend fun modelUsage(session: Session, days: Int): ApiResult<ModelUsageResponse> =
        read(session, "/api/app/model-usage?days=$days", ModelUsageResponse.serializer())

    override suspend fun chatModels(session: Session): ApiResult<ChatModelsResponse> =
        read(session, "/api/app/models", ChatModelsResponse.serializer())

    override suspend fun providerUsage(session: Session, days: Int): ApiResult<ProviderUsageResponse> =
        read(session, "/api/app/model-usage/providers?days=$days", ProviderUsageResponse.serializer())

    override suspend fun requestLog(session: Session, provider: String, model: String): ApiResult<RequestLogResponse> =
        read(session, "/api/app/model-usage/requests?provider=${java.net.URLEncoder.encode(provider, "UTF-8")}&model=${java.net.URLEncoder.encode(model, "UTF-8")}", RequestLogResponse.serializer())

    override suspend fun primaryChannel(session: Session): ApiResult<PrimaryChannelResponse> =
        read(session, "/api/app/primary-channel", PrimaryChannelResponse.serializer())

    override suspend fun setPrimaryChannel(session: Session, channel: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/primary-channel", writer.encodeToString(PrimaryChannelWrite.serializer(), PrimaryChannelWrite(channel)))

    // --- his studies ---

    override suspend fun study(session: Session): ApiResult<StudyResponse> = read(session, "/api/app/study", StudyResponse.serializer())

    override suspend fun addCourse(session: Session, code: String, title: String?): ApiResult<Unit> =
        unit(session, "POST", "/api/app/study/course", writer.encodeToString(StudyCourseWrite.serializer(), StudyCourseWrite(code, title?.takeIf { it.isNotBlank() })))

    override suspend fun addExam(session: Session, course: String, date: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/study/exam", writer.encodeToString(StudyExamWrite.serializer(), StudyExamWrite(course, date)))

    override suspend fun addSlot(session: Session, course: String?, weekday: Int, startHour: Int, endHour: Int): ApiResult<Unit> =
        unit(session, "POST", "/api/app/study/slot", writer.encodeToString(StudySlotWrite.serializer(), StudySlotWrite(course?.takeIf { it.isNotBlank() }, weekday, startHour, endHour)))

    override suspend fun forgetCourse(session: Session, code: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/study/forget", writer.encodeToString(StudyForgetWrite.serializer(), StudyForgetWrite(code)))

    // --- her persona and standing instructions ---

    override suspend fun agent(session: Session): ApiResult<AgentResponse> = read(session, "/api/app/agent", AgentResponse.serializer())

    override suspend fun savePersona(session: Session, text: String): ApiResult<Unit> =
        unit(session, "PUT", "/api/app/agent/persona", writer.encodeToString(PersonaWrite.serializer(), PersonaWrite(text)))

    override suspend fun addInstruction(session: Session, text: String): ApiResult<Unit> =
        unit(session, "POST", "/api/app/agent/instructions", writer.encodeToString(InstructionWrite.serializer(), InstructionWrite(text)))

    override suspend fun dropInstruction(session: Session, id: Long): ApiResult<Unit> = unit(session, "DELETE", "/api/app/agent/instructions/$id")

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
    private suspend fun <T> executeRaw(request: Request, parse: (ByteArray) -> T): ApiResult<T> = executeFull(request) { bytes, _ -> parse(bytes) }

    /** The same, for a caller that also needs a response header (a still of her browser says how old it is). */
    private suspend fun <T> executeFull(request: Request, parse: (ByteArray, Headers) -> T): ApiResult<T> = withContext(Dispatchers.IO) {
        val (status, bytes, headers) = try {
            http.newCall(request).await().use { Triple(it.code, it.body?.bytes() ?: ByteArray(0), it.headers) }
        } catch (e: IOException) {
            return@withContext ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        }
        if (status in 200..299) {
            return@withContext try {
                ApiResult.Ok(parse(bytes, headers))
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
