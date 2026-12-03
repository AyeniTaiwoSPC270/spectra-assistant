package ng.spectra.app.data

/** A share gateway that records what it was handed, as the channel, text, address, title and note (or name, type, size and note for a file). */
class FakeShareGateway : ShareGateway {
    val texts = mutableListOf<List<String?>>()
    val uploads = mutableListOf<List<Any?>>()
    var result: ApiResult<Unit> = ApiResult.Ok(Unit)

    override suspend fun shareText(session: Session, channel: String, text: String?, url: String?, title: String?, note: String?): ApiResult<Unit> {
        texts += listOf(channel, text, url, title, note)
        return result
    }

    override suspend fun shareFile(session: Session, channel: String, name: String, mime: String, bytes: ByteArray, note: String?): ApiResult<Unit> {
        uploads += listOf(channel, name, mime, bytes.size, note)
        return result
    }
}
