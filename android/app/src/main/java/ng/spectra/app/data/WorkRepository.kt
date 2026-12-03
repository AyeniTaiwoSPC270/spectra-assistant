package ng.spectra.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge

private const val KICK = "kick"

/** Everything the work screens show, read together so they never disagree with one another. */
data class WorkSnapshot(
    val runs: List<RunCardDto>,
    val approvals: List<ApprovalDto>,
    val timeline: TimelineResponse,
)

/** Server events that can change what the work screens show. */
private val WorkEvents = setOf("run", "notice", "run_action", "pending_action", "channel_message")

class WorkRepository(
    private val gateway: WorkGateway,
    private val events: (Session) -> Flow<ServerEvent>,
    private val pollMs: Long = 60_000,
    private val retryMs: Long = 5_000,
    private val debounceMs: Long = 300,
) {
    /** [kick] asks for a fresh read now, for when the phone itself just changed something. */
    fun observe(session: Session, kick: Flow<Unit> = emptyFlow()): Flow<Load<WorkSnapshot>> =
        refreshing(merge(events(session), kick.map { ServerEvent(KICK, "{}") }), { it.type in WorkEvents || it.type == KICK }, pollMs, retryMs, debounceMs) {
            snapshot(session)
        }

    /** All three reads or none: a half-snapshot would show a plan waiting that the timeline has already moved past. */
    private suspend fun snapshot(session: Session): ApiResult<WorkSnapshot> {
        val runs = gateway.runs(session)
        if (runs is ApiResult.Failed) return runs
        val approvals = gateway.approvals(session)
        if (approvals is ApiResult.Failed) return approvals
        val timeline = gateway.timeline(session)
        if (timeline is ApiResult.Failed) return timeline
        return ApiResult.Ok(
            WorkSnapshot(
                (runs as ApiResult.Ok).value,
                (approvals as ApiResult.Ok).value,
                (timeline as ApiResult.Ok).value,
            ),
        )
    }
}
