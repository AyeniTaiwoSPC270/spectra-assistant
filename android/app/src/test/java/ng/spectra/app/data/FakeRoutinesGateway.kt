package ng.spectra.app.data

/** A routines gateway whose answers are scripted; it records what it was asked. */
class FakeRoutinesGateway(
    var routinesResult: ApiResult<RoutinesResponse> = ApiResult.Ok(RoutinesResponse()),
) : RoutinesGateway {
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var runResult: ApiResult<Long> = ApiResult.Ok(1L)
    var listCalls = 0
        private set
    val actions = mutableListOf<Pair<Long, String>>()
    val ran = mutableListOf<Long>()
    val deleted = mutableListOf<Long>()

    override suspend fun routines(session: Session): ApiResult<RoutinesResponse> {
        listCalls += 1
        return routinesResult
    }

    override suspend fun routineAction(session: Session, id: Long, action: String): ApiResult<Unit> {
        actions += id to action
        return writeResult
    }

    override suspend fun runRoutine(session: Session, id: Long): ApiResult<Long> {
        ran += id
        return runResult
    }

    override suspend fun deleteRoutine(session: Session, id: Long): ApiResult<Unit> {
        deleted += id
        return writeResult
    }
}
