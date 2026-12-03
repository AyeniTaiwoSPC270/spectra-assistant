package ng.spectra.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** One thing she told him without being asked: a notice, with the run it belongs to when there is one. */
@Serializable
data class NoticeDto(
    val id: Long,
    val ts: Long,
    val kind: String,
    val event: String? = null,
    val runId: Long? = null,
    val urgent: Boolean = false,
    val text: String,
)

@Serializable
data class NoticesResponse(val items: List<NoticeDto> = emptyList(), val latestId: Long = 0)

@Serializable
data class SpendDto(val todayUsd: Double = 0.0, val runsToday: Int = 0)

/** A timeline entry is either a run (type "run") or something she said (type "notice"). */
@Serializable
data class TimelineEntryDto(
    val type: String,
    val id: String,
    val ts: Long,
    val runId: Long? = null,
    val goal: String? = null,
    val state: String? = null,
    val stepsDone: Int = 0,
    val stepsTotal: Int = 0,
    val costUsd: Double? = null,
    val summary: String? = null,
    val failure: String? = null,
    val noticeId: Long? = null,
    val kind: String? = null,
    val urgent: Boolean = false,
    val text: String? = null,
)

@Serializable
data class TimelineResponse(
    val generatedAt: Long,
    val since: Long = 0,
    val spend: SpendDto = SpendDto(),
    val entries: List<TimelineEntryDto> = emptyList(),
)

@Serializable
data class RunCardDto(
    val id: Long,
    val goal: String,
    val state: String,
    val plan: String? = null,
    val stepsDone: Int = 0,
    val stepsTotal: Int = 0,
    val current: String? = null,
    val costUsd: Double? = null,
    val waitingForPlan: Boolean = false,
    val updatedAt: Long = 0,
)

@Serializable
data class RunsResponse(val items: List<RunCardDto> = emptyList())

@Serializable
data class StepDto(val seq: Int, val title: String, val status: String, val note: String? = null)

@Serializable
data class RunEventDto(val ts: Long, val kind: String)

@Serializable
data class RunActionDto(val id: Long, val tool: String, val actionClass: String, val summary: String)

@Serializable
data class RunDto(
    val id: Long,
    val goal: String,
    val state: String,
    val plan: String? = null,
    val planReview: Boolean = false,
    val planApproved: Boolean = false,
    val revisions: Int = 0,
    val canChange: Boolean = false,
    val steps: List<StepDto> = emptyList(),
    val costUsd: Double? = null,
    val budgetUsd: Double? = null,
    val failure: String? = null,
    val result: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class RunDetailResponse(
    val run: RunDto,
    val events: List<RunEventDto> = emptyList(),
    val actions: List<RunActionDto> = emptyList(),
)

/** Something waiting for a yes: a plan ("plan"), an action inside a task ("action") or a drafted message ("message"). */
@Serializable
data class ApprovalDto(
    val kind: String,
    val id: Long,
    val runId: Long? = null,
    val title: String,
    val preview: String,
    val actionClass: String? = null,
    val createdAt: Long = 0,
    val expiresAt: Long? = null,
)

@Serializable
data class ApprovalsResponse(val items: List<ApprovalDto> = emptyList())

@Serializable
data class StartRunRequest(@SerialName("review_plan") val reviewPlan: Boolean, val goal: String)

@Serializable
data class StartRunResponse(val id: Long)

@Serializable
data class ChangePlanRequest(val note: String)
