package ng.spectra.app.data

/** Her rules, how far she may go in each app, the pause switch, the two resets and what happened. */
interface ControlGateway {
    suspend fun rules(session: Session): ApiResult<RulesResponse>
    suspend fun setRule(session: Session, actionClass: String, mode: String): ApiResult<Unit>
    suspend fun apps(session: Session): ApiResult<AppsResponse>
    suspend fun setCeiling(session: Session, appId: String, ceiling: String): ApiResult<Unit>

    /** The secret goes in here and is never read back. */
    suspend fun saveToken(session: Session, provider: String, token: String): ApiResult<Unit>
    suspend fun removeConnection(session: Session, provider: String): ApiResult<Unit>
    suspend fun pause(session: Session): ApiResult<PauseResponse>
    suspend fun setPaused(session: Session, paused: Boolean): ApiResult<PauseResponse>

    /** What a reset would remove, without removing it. `level` is "memory" or "everything". */
    suspend fun resetPreview(session: Session, level: String): ApiResult<ResetPreview>
    suspend fun reset(session: Session, level: String): ApiResult<ResetResult>
    suspend fun activity(session: Session, before: Long? = null): ApiResult<ActivityResponse>
}
