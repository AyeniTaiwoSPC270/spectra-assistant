package ng.spectra.app.voice

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WavAndSpeechTextTest {
    @Test
    fun theWavHeaderDescribesMonoSixteenBitPcm() {
        val pcm = shortArrayOf(1, -2, 300, -400)
        val wav = Wav.encode(pcm, 16_000)
        val buffer = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        fun text(at: Int) = String(wav, at, 4, Charsets.US_ASCII)
        assertEquals("RIFF", text(0))
        assertEquals(36 + pcm.size * 2, buffer.getInt(4))
        assertEquals("WAVE", text(8))
        assertEquals("fmt ", text(12))
        assertEquals(16, buffer.getInt(16))
        assertEquals(1, buffer.getShort(20).toInt())
        assertEquals(1, buffer.getShort(22).toInt())
        assertEquals(16_000, buffer.getInt(24))
        assertEquals(32_000, buffer.getInt(28))
        assertEquals(2, buffer.getShort(32).toInt())
        assertEquals(16, buffer.getShort(34).toInt())
        assertEquals("data", text(36))
        assertEquals(pcm.size * 2, buffer.getInt(40))
        assertEquals(44 + pcm.size * 2, wav.size)
        assertEquals(listOf<Short>(1, -2, 300, -400), (0 until 4).map { buffer.getShort(44 + it * 2) })
    }

    @Test
    fun markdownLinksAndListsBecomePlainSpeech() {
        assertEquals("Here is the plan and a link", SpeechText.forSpeaking("**Here** is the *plan* and [a link](https://example.com/x)"))
        assertEquals("Open a link now", SpeechText.forSpeaking("Open https://example.com/very/long/path now"))
        assertEquals("One Two Three", SpeechText.forSpeaking("- One\n- Two\n• Three"))
        assertEquals("Heading text", SpeechText.forSpeaking("# Heading `text`"))
    }

    @Test
    fun whitespaceCollapsesAndEmptyStaysEmpty() {
        assertEquals("a b c", SpeechText.forSpeaking("a \n\n b\t c"))
        assertEquals("", SpeechText.forSpeaking("   "))
    }

    @Test
    fun aLongReplyIsCutAtASentenceEnd() {
        val text = ("This is a sentence that goes on. ".repeat(60)).trim()
        val spoken = SpeechText.forSpeaking(text, maxChars = 200)
        assertTrue(spoken.length <= 200)
        assertTrue(spoken.endsWith("."))
    }

    @Test
    fun aLongSentenceWithNoEndIsCutAtAWordNotMidWord() {
        val spoken = SpeechText.forSpeaking("word ".repeat(100).trim(), maxChars = 50)
        assertTrue(spoken.length <= 50)
        assertTrue(spoken.split(" ").all { it == "word" })
    }
}
