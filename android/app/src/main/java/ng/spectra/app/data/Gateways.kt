package ng.spectra.app.data

import kotlinx.serialization.json.JsonElement

/**
 * One small interface per area, so a view-model test fakes only what it uses. [SpectraApi]
 * implements all of them.
 */
interface NoticeGateway {
    suspend fun notices(session: Session, after: Long): ApiResult<NoticesResponse>
}

interface WorkGateway {
    suspend fun timeline(session: Session, since: Long? = null): ApiResult<TimelineResponse>
    suspend fun runs(session: Session): ApiResult<List<RunCardDto>>
    suspend fun run(session: Session, id: Long): ApiResult<RunDetailResponse>
    suspend fun approvals(session: Session): ApiResult<List<ApprovalDto>>
    suspend fun startRun(session: Session, goal: String, reviewPlan: Boolean): ApiResult<StartRunResponse>
    suspend fun goAhead(session: Session, runId: Long): ApiResult<Unit>
    suspend fun changePlan(session: Session, runId: Long, note: String): ApiResult<Unit>
    suspend fun pause(session: Session, runId: Long): ApiResult<Unit>
    suspend fun resume(session: Session, runId: Long): ApiResult<Unit>
    suspend fun stop(session: Session, runId: Long): ApiResult<Unit>

    /** Approve or reject whatever an approval is: a plan, an action in a task, or a drafted message. */
    suspend fun decide(session: Session, approval: ApprovalDto, approve: Boolean): ApiResult<Unit>
}

interface TeamGateway {
    suspend fun team(session: Session): ApiResult<TeamResponse>
    suspend fun createTeammate(session: Session, write: TeammateWrite): ApiResult<Unit>
    suspend fun updateTeammate(session: Session, name: String, write: TeammateWrite): ApiResult<Unit>
    suspend fun dropTeammate(session: Session, name: String): ApiResult<Unit>
}

interface MemoryGateway {
    suspend fun memory(session: Session): ApiResult<MemoryResponse>
    suspend fun editMemory(session: Session, id: Long, content: String): ApiResult<Unit>
    suspend fun forgetMemory(session: Session, id: Long): ApiResult<Unit>

    /** Forget everything she picked up on her own; returns how many. */
    suspend fun forgetAuto(session: Session): ApiResult<Int>
    suspend fun forgetLesson(session: Session, id: Long): ApiResult<Unit>
}

interface BriefGateway {
    suspend fun brief(session: Session): ApiResult<BriefDto>

    /** Mute or bring back a source ("from:ada@x.com", "event:standup", "task:12"). */
    suspend fun setMuted(session: Session, key: String, mute: Boolean): ApiResult<Unit>
}

class SpokenAudio(val bytes: ByteArray, val extension: String)

interface VoiceGateway {
    suspend fun transcribe(session: Session, audio: ByteArray, mime: String): ApiResult<TranscribeResponse>
    suspend fun say(session: Session, text: String): ApiResult<SpokenAudio>
}

interface ShareGateway {
    suspend fun shareText(session: Session, channel: String, text: String?, url: String?, title: String?, note: String?): ApiResult<Unit>
    suspend fun shareFile(session: Session, channel: String, name: String, mime: String, bytes: ByteArray, note: String?): ApiResult<Unit>
}

interface PhoneGateway {
    suspend fun phoneRequests(session: Session): ApiResult<List<PhoneRequestDto>>
    suspend fun answerPhone(session: Session, id: Long, answered: Boolean, result: JsonElement?): ApiResult<Unit>
}
