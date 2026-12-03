package ng.spectra.app.data

/** A memory gateway whose answers are scripted; it records what it was asked. */
class FakeMemoryGateway(
    var memoryResult: ApiResult<MemoryResponse> = ApiResult.Ok(MemoryResponse()),
) : MemoryGateway {
    var memoryCalls = 0
        private set
    val edited = mutableListOf<Pair<Long, String>>()
    val forgotten = mutableListOf<Long>()
    val lessonsForgotten = mutableListOf<Long>()
    var forgetAutoCalls = 0
        private set
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var forgetAutoResult: ApiResult<Int> = ApiResult.Ok(0)

    override suspend fun memory(session: Session): ApiResult<MemoryResponse> {
        memoryCalls += 1
        return memoryResult
    }

    override suspend fun editMemory(session: Session, id: Long, content: String): ApiResult<Unit> {
        edited += id to content
        return writeResult
    }

    override suspend fun forgetMemory(session: Session, id: Long): ApiResult<Unit> {
        forgotten += id
        return writeResult
    }

    override suspend fun forgetAuto(session: Session): ApiResult<Int> {
        forgetAutoCalls += 1
        return forgetAutoResult
    }

    override suspend fun forgetLesson(session: Session, id: Long): ApiResult<Unit> {
        lessonsForgotten += id
        return writeResult
    }
}
