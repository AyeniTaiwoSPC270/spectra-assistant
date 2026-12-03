package ng.spectra.app.data

/** A brief gateway whose answer is scripted; it records every mute and unmute. */
class FakeBriefGateway(
    var briefResult: ApiResult<BriefDto> = ApiResult.Ok(BriefDto()),
) : BriefGateway {
    var briefCalls = 0
        private set
    val changes = mutableListOf<Pair<String, Boolean>>()
    var changeResult: ApiResult<Unit> = ApiResult.Ok(Unit)

    override suspend fun brief(session: Session): ApiResult<BriefDto> {
        briefCalls += 1
        return briefResult
    }

    override suspend fun setMuted(session: Session, key: String, mute: Boolean): ApiResult<Unit> {
        changes += key to mute
        return changeResult
    }
}
