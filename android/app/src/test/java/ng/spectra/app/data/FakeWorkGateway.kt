package ng.spectra.app.data

/**
 * A work gateway whose answers are scripted. Each read has a script; the last entry repeats, so a
 * test only lists what changes. Every write is recorded.
 */
class FakeWorkGateway : WorkGateway {
    var runsScript: List<ApiResult<List<RunCardDto>>> = listOf(ApiResult.Ok(emptyList()))
    var approvalsScript: List<ApiResult<List<ApprovalDto>>> = listOf(ApiResult.Ok(emptyList()))
    var timelineScript: List<ApiResult<TimelineResponse>> = listOf(ApiResult.Ok(TimelineResponse(1L)))
    var runScript: List<ApiResult<RunDetailResponse>> = emptyList()

    var runsCalls = 0
        private set
    var approvalsCalls = 0
        private set
    var timelineCalls = 0
        private set
    var runCalls = 0
        private set

    val decisions = mutableListOf<Pair<ApprovalDto, Boolean>>()
    var decideResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    val started = mutableListOf<Pair<String, Boolean>>()
    var startResult: ApiResult<StartRunResponse> = ApiResult.Ok(StartRunResponse(1))
    val goAheads = mutableListOf<Long>()
    val changes = mutableListOf<Pair<Long, String>>()
    val pauses = mutableListOf<Long>()
    val resumes = mutableListOf<Long>()
    val stops = mutableListOf<Long>()
    var controlResult: ApiResult<Unit> = ApiResult.Ok(Unit)

    private fun <T> next(script: List<ApiResult<T>>, calls: Int): ApiResult<T> = script[minOf(calls, script.lastIndex)]

    override suspend fun timeline(session: Session, since: Long?): ApiResult<TimelineResponse> = next(timelineScript, timelineCalls).also { timelineCalls += 1 }

    override suspend fun runs(session: Session): ApiResult<List<RunCardDto>> = next(runsScript, runsCalls).also { runsCalls += 1 }

    override suspend fun run(session: Session, id: Long): ApiResult<RunDetailResponse> = next(runScript, runCalls).also { runCalls += 1 }

    override suspend fun approvals(session: Session): ApiResult<List<ApprovalDto>> = next(approvalsScript, approvalsCalls).also { approvalsCalls += 1 }

    override suspend fun startRun(session: Session, goal: String, reviewPlan: Boolean): ApiResult<StartRunResponse> {
        started += goal to reviewPlan
        return startResult
    }

    override suspend fun goAhead(session: Session, runId: Long): ApiResult<Unit> {
        goAheads += runId
        return controlResult
    }

    override suspend fun changePlan(session: Session, runId: Long, note: String): ApiResult<Unit> {
        changes += runId to note
        return controlResult
    }

    override suspend fun pause(session: Session, runId: Long): ApiResult<Unit> {
        pauses += runId
        return controlResult
    }

    override suspend fun resume(session: Session, runId: Long): ApiResult<Unit> {
        resumes += runId
        return controlResult
    }

    override suspend fun stop(session: Session, runId: Long): ApiResult<Unit> {
        stops += runId
        return controlResult
    }

    override suspend fun decide(session: Session, approval: ApprovalDto, approve: Boolean): ApiResult<Unit> {
        decisions += approval to approve
        return decideResult
    }
}
