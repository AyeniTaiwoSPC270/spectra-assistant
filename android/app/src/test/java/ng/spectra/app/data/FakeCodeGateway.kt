package ng.spectra.app.data

/** A coding gateway whose answers are scripted; it records what it was asked. */
class FakeCodeGateway(
    var reposResult: ApiResult<List<RepoDto>> = ApiResult.Ok(emptyList()),
) : CodeGateway {
    var sessionsResult: ApiResult<List<CodeSessionDto>> = ApiResult.Ok(emptyList())
    var startResult: ApiResult<CodeStarted> = ApiResult.Ok(CodeStarted(7))
    var detailResult: ApiResult<CodeSessionDetail> = ApiResult.Ok(CodeSessionDetail(id = 7, repo = "demo", mode = "manual", status = "active"))
    var diffResult: ApiResult<CodeDiffDto> = ApiResult.Ok(CodeDiffDto())
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var detailCalls = 0
        private set
    val started = mutableListOf<Triple<String, String, String>>()
    val stopped = mutableListOf<Long>()
    val modes = mutableListOf<Pair<Long, String>>()
    val decisions = mutableListOf<Pair<Long, Boolean>>()

    override suspend fun codeRepos(session: Session) = reposResult

    override suspend fun codeSessions(session: Session) = sessionsResult

    override suspend fun startCode(session: Session, repo: String, goal: String, mode: String): ApiResult<CodeStarted> {
        started += Triple(repo, goal, mode)
        return startResult
    }

    override suspend fun codeSession(session: Session, id: Long): ApiResult<CodeSessionDetail> {
        detailCalls += 1
        return detailResult
    }

    override suspend fun codeDiff(session: Session, id: Long) = diffResult

    override suspend fun stopCode(session: Session, id: Long): ApiResult<Unit> {
        stopped += id
        return writeResult
    }

    override suspend fun setCodeMode(session: Session, id: Long, mode: String): ApiResult<Unit> {
        modes += id to mode
        return writeResult
    }

    override suspend fun decideCode(session: Session, approvalId: Long, allow: Boolean): ApiResult<Unit> {
        decisions += approvalId to allow
        return writeResult
    }
}
