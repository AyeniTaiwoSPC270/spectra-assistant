package ng.spectra.app.data

/** A team gateway whose answers are scripted; it records what it was asked. */
class FakeTeamGateway(
    var teamResult: ApiResult<TeamResponse> = ApiResult.Ok(TeamResponse()),
) : TeamGateway {
    var teamCalls = 0
        private set
    val created = mutableListOf<TeammateWrite>()
    val updated = mutableListOf<Pair<String, TeammateWrite>>()
    val dropped = mutableListOf<String>()
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)

    override suspend fun team(session: Session): ApiResult<TeamResponse> {
        teamCalls += 1
        return teamResult
    }

    override suspend fun createTeammate(session: Session, write: TeammateWrite): ApiResult<Unit> {
        created += write
        return writeResult
    }

    override suspend fun updateTeammate(session: Session, name: String, write: TeammateWrite): ApiResult<Unit> {
        updated += name to write
        return writeResult
    }

    override suspend fun dropTeammate(session: Session, name: String): ApiResult<Unit> {
        dropped += name
        return writeResult
    }
}
