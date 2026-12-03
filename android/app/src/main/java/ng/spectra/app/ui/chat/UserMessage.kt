package ng.spectra.app.ui.chat

/**
 * His own message as he should see it. What he sent with an attachment is saved as the longer text the
 * server composed for her: his caption, a line saying what it was, a card line for the file, and a wrapped
 * block of what was in it. He sees his words and the file as a card; the wrapper is hidden, except for a
 * voice note, where the words she heard are shown so he can check them.
 */
object UserMessage {
    private val Block = Regex("\\n?<untrusted>\\n?([\\s\\S]*?)\\n?</untrusted>")

    data class Shown(val text: String, val files: List<AttachedFile>)

    fun parse(raw: String): Shown {
        val inner = Block.find(raw)?.groupValues?.get(1)?.trim()
        val parts = ChatPictures.split(Block.replace(raw, "").trim())
        val heardIt = parts.text.contains("Voice message from my phone") && !inner.isNullOrBlank()
        val text = if (heardIt) "${parts.text}\n“$inner”" else parts.text
        return Shown(text, parts.files)
    }
}
