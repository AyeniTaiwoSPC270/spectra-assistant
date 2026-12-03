package ng.spectra.app.voice

/** Makes a written reply fit to be read aloud: no markdown, no raw links, one breath at a time. */
object SpeechText {
    private val Link = Regex("\\[([^\\]]+)]\\([^)]*\\)")
    private val Url = Regex("https?://\\S+")
    private val Markup = Regex("[*_`#>]+")
    private val ListDash = Regex("(?m)^\\s*[-•]\\s+")
    private val Space = Regex("\\s+")

    fun forSpeaking(text: String, maxChars: Int = 900): String {
        val plain = text
            .replace(Link, "$1")
            .replace(Url, "a link")
            .replace(ListDash, "")
            .replace(Markup, "")
            .replace(Space, " ")
            .trim()
        if (plain.length <= maxChars) return plain
        val cut = plain.take(maxChars)
        // At the last sentence end if there is one, else at a word, so it never stops mid-word.
        val sentence = cut.lastIndexOfAny(charArrayOf('.', '!', '?'))
        if (sentence > maxChars / 3) return cut.take(sentence + 1)
        val word = cut.lastIndexOf(' ')
        return if (word > 0) cut.take(word) else cut
    }
}
