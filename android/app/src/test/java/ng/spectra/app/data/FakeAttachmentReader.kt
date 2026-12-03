package ng.spectra.app.data

/** An attachment reader whose answers are scripted by address; it records what it was asked. */
class FakeAttachmentReader(
    var answers: MutableMap<String, AttachmentResult> = mutableMapOf(),
    var default: AttachmentResult = AttachmentResult.Unreadable,
) : AttachmentReader {
    val asked = mutableListOf<String>()

    override suspend fun read(uri: String): AttachmentResult {
        asked += uri
        return answers[uri] ?: default
    }
}
