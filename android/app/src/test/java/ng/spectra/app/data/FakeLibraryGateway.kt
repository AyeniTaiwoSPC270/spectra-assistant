package ng.spectra.app.data

/** A library gateway whose answers are scripted; it records what it was asked. */
class FakeLibraryGateway(
    var libraryResult: ApiResult<LibraryResponse> = ApiResult.Ok(LibraryResponse()),
) : LibraryGateway {
    var deleteResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var bytesResult: (String) -> ApiResult<ByteArray> = { ApiResult.Ok(ByteArray(0)) }
    val listCalls = mutableListOf<Pair<String?, Long?>>()
    val deleted = mutableListOf<Long>()
    val bytesAsked = mutableListOf<String>()

    override suspend fun library(session: Session, kind: String?, before: Long?): ApiResult<LibraryResponse> {
        listCalls += kind to before
        return libraryResult
    }

    override suspend fun deleteItem(session: Session, id: Long): ApiResult<Unit> {
        deleted += id
        return deleteResult
    }

    override suspend fun fileBytes(session: Session, fileId: String): ApiResult<ByteArray> {
        bytesAsked += fileId
        return bytesResult(fileId)
    }
}
