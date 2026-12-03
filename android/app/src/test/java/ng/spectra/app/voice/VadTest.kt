package ng.spectra.app.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VadTest {
    private val vad = Vad()
    private val n get() = vad.frameSamples

    /** A square wave at this amplitude has exactly this RMS. */
    private fun frame(rms: Int) = ShortArray(n) { if (it % 2 == 0) rms.toShort() else (-rms).toShort() }
    private fun quiet() = frame(300)
    private fun loud() = frame(3_000)

    private fun feed(vad: Vad, count: Int, make: () -> ShortArray) = (1..count).map { vad.feed(make()) }

    @Test
    fun aFrameIs30MillisecondsAt16Kilohertz() {
        assertEquals(480, n)
    }

    @Test
    fun silenceNeverTriggersAndASteadyFanIsLearnedAsTheRoom() {
        assertTrue(feed(vad, 100) { quiet() }.all { it == Vad.Event.None })
        val fan = Vad()
        assertTrue("a fan at RMS 900 is the room, not speech", feed(fan, 100) { frame(900) }.all { it == Vad.Event.None })
    }

    @Test
    fun speechStartsOnTheThirdLoudFrameAndNotBefore() {
        feed(vad, 20) { quiet() }
        assertEquals(Vad.Event.None, vad.feed(loud()))
        assertEquals(Vad.Event.None, vad.feed(loud()))
        assertEquals(Vad.Event.Started, vad.feed(loud()))
    }

    @Test
    fun aSingleClickIsNotSpeech() {
        feed(vad, 20) { quiet() }
        assertEquals(Vad.Event.None, vad.feed(loud()))
        assertTrue(feed(vad, 30) { quiet() }.all { it == Vad.Event.None })
    }

    @Test
    fun speechEndsAfterNinetyHundredsOfSilenceAndKeepsItsPreRoll() {
        feed(vad, 20) { quiet() }
        feed(vad, 10) { loud() }
        val events = feed(vad, 30) { quiet() }
        assertEquals(Vad.Event.Ended, events.last())
        assertTrue(events.dropLast(1).all { it == Vad.Event.None })
        val utterance = vad.takeUtterance()
        // Ten frames of pre-roll (seven quiet, three loud), seven more loud, thirty quiet.
        val frames = utterance.size / n
        assertTrue("expected about 47 frames, got $frames", frames in 46..48)
        assertEquals("it starts with the room before the speech", 300, utterance[0].toInt())
    }

    @Test
    fun aBlipShorterThanTheMinimumIsDiscarded() {
        feed(vad, 20) { quiet() }
        feed(vad, 3) { loud() }
        val events = feed(vad, 30) { quiet() }
        assertEquals(Vad.Event.TooShort, events.last())
        assertEquals(0, vad.takeUtterance().size)
    }

    @Test
    fun speechThatNeverStopsIsCutAtThirtySeconds() {
        feed(vad, 20) { quiet() }
        val events = feed(vad, 1_100) { loud() }
        val ended = events.indexOf(Vad.Event.Ended)
        assertTrue("it never ended", ended >= 0)
        assertTrue("it ended at frame $ended", ended in 990..1_010)
    }

    @Test
    fun aRaisedThresholdKeepsAnEchoFromStartingSpeech() {
        feed(vad, 20) { quiet() }
        val echo = ShortArray(n) { if (it % 2 == 0) 2_000 else -2_000 }
        assertTrue(feed(vad, 5) { echo }.contains(Vad.Event.Started))
        val boosted = Vad()
        feed(boosted, 20) { quiet() }
        assertTrue((1..10).map { boosted.feed(echo, thresholdBoost = 2.5) }.none { it == Vad.Event.Started })
    }

    @Test
    fun resetReturnsItToTheQuietState() {
        feed(vad, 20) { quiet() }
        feed(vad, 5) { loud() }
        vad.reset()
        assertEquals(0, vad.takeUtterance().size)
        assertEquals(Vad.Event.None, vad.feed(loud()))
    }
}
