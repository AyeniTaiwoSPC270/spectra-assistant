package ng.spectra.app.data

/** Coding sessions that run on the server: start one, watch it, answer what it asks, stop it. */
interface CodeGateway {
    suspend fun codeRepos(session: Session): ApiResult<List<RepoDto>>
    suspend fun codeSessions(session: Session): ApiResult<List<CodeSessionDto>>
    suspend fun startCode(session: Session, repo: String, goal: String, mode: String): ApiResult<CodeStarted>
    suspend fun codeSession(session: Session, id: Long): ApiResult<CodeSessionDetail>
    suspend fun codeDiff(session: Session, id: Long): ApiResult<CodeDiffDto>
    suspend fun stopCode(session: Session, id: Long): ApiResult<Unit>

    /** Takes effect from the next turn; the server answers 409 `TURN_RUNNING` while one is in flight. */
    suspend fun setCodeMode(session: Session, id: Long, mode: String): ApiResult<Unit>
    suspend fun decideCode(session: Session, approvalId: Long, allow: Boolean): ApiResult<Unit>
}
