package ng.spectra.app.data

/** A control gateway whose answers are scripted; it records what it was asked. */
class FakeControlGateway(
    var rulesResult: ApiResult<RulesResponse> = ApiResult.Ok(RulesResponse()),
    var appsResult: ApiResult<AppsResponse> = ApiResult.Ok(AppsResponse()),
    var pauseResult: ApiResult<PauseResponse> = ApiResult.Ok(PauseResponse()),
    var previewResult: ApiResult<ResetPreview> = ApiResult.Ok(ResetPreview("memory", ResetCounts())),
    var resetResult: ApiResult<ResetResult> = ApiResult.Ok(ResetResult("memory", ResetCounts())),
    var activityResult: ApiResult<ActivityResponse> = ApiResult.Ok(ActivityResponse()),
) : ControlGateway {
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var rulesCalls = 0
        private set
    var appsCalls = 0
        private set
    val rulesSet = mutableListOf<Pair<String, String>>()
    val ceilingsSet = mutableListOf<Pair<String, String>>()
    val tokensSaved = mutableListOf<Pair<String, String>>()
    val connectionsRemoved = mutableListOf<String>()
    val pausedSet = mutableListOf<Boolean>()
    val previewLevels = mutableListOf<String>()
    val resetLevels = mutableListOf<String>()
    val activityBefore = mutableListOf<Long?>()

    override suspend fun rules(session: Session): ApiResult<RulesResponse> {
        rulesCalls += 1
        return rulesResult
    }

    override suspend fun setRule(session: Session, actionClass: String, mode: String): ApiResult<Unit> {
        rulesSet += actionClass to mode
        return writeResult
    }

    override suspend fun apps(session: Session): ApiResult<AppsResponse> {
        appsCalls += 1
        return appsResult
    }

    override suspend fun setCeiling(session: Session, appId: String, ceiling: String): ApiResult<Unit> {
        ceilingsSet += appId to ceiling
        return writeResult
    }

    override suspend fun saveToken(session: Session, provider: String, token: String): ApiResult<Unit> {
        tokensSaved += provider to token
        return writeResult
    }

    override suspend fun removeConnection(session: Session, provider: String): ApiResult<Unit> {
        connectionsRemoved += provider
        return writeResult
    }

    override suspend fun pause(session: Session): ApiResult<PauseResponse> = pauseResult

    override suspend fun setPaused(session: Session, paused: Boolean): ApiResult<PauseResponse> {
        pausedSet += paused
        return pauseResult
    }

    override suspend fun resetPreview(session: Session, level: String): ApiResult<ResetPreview> {
        previewLevels += level
        return previewResult
    }

    override suspend fun reset(session: Session, level: String): ApiResult<ResetResult> {
        resetLevels += level
        return resetResult
    }

    override suspend fun activity(session: Session, before: Long?): ApiResult<ActivityResponse> {
        activityBefore += before
        return activityResult
    }
}
