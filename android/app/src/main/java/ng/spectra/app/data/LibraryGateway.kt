package ng.spectra.app.data

interface LibraryGateway {
    /** `kind` is "image", "document" or "other"; null lists everything. `before` is the id of the last item seen. */
    suspend fun library(session: Session, kind: String? = null, before: Long? = null): ApiResult<LibraryResponse>
    suspend fun deleteItem(session: Session, id: Long): ApiResult<Unit>
    suspend fun fileBytes(session: Session, fileId: String): ApiResult<ByteArray>
}
