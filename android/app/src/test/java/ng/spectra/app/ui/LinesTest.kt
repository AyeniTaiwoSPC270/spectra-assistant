package ng.spectra.app.ui

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinesTest {
    @Test
    fun theMorningLineIsTheOneInTheSpec() {
        assertEquals(
            "Morning. You slept, I worked. Just one thing needs you.",
            Lines.greeting(needsYou = 1, running = 0, hour = 7, asleep = false),
        )
    }

    @Test
    fun severalThingsAreCountedAndTheMorningStillHasItsOpening() {
        assertEquals("Morning. You slept, I worked. 3 things need you.", Lines.greeting(3, 0, 9, false))
    }

    @Test
    fun laterInTheDayTheSleepingJokeGoes() {
        assertEquals("Afternoon. Just one thing needs you.", Lines.greeting(1, 0, 14, false))
        assertEquals("Evening. 3 things need you.", Lines.greeting(3, 0, 20, false))
    }

    @Test
    fun whenNothingNeedsHimButWorkIsRunning() {
        assertEquals("Morning. Busy, in a good way. One job running.", Lines.greeting(0, 1, 9, false))
        assertEquals("Afternoon. Busy, in a good way. 2 jobs running.", Lines.greeting(0, 2, 15, false))
    }

    @Test
    fun whenEverythingIsQuiet() {
        assertEquals("All quiet. I tidied while you were out. Go be a person.", Lines.greeting(0, 0, 10, false))
    }

    @Test
    fun inQuietHoursShesAsleepWhateverElseIsGoingOn() {
        assertEquals("Shh. I will only wake you if it really matters.", Lines.greeting(0, 0, 23, true))
    }

    @Test
    fun needingHimOutranksBeingBusy() {
        assertTrue(Lines.greeting(1, 4, 9, false).contains("needs you"))
    }

    @Test
    fun noLineUsesEmojiOrAnythingOutsidePlainText() {
        val lines = listOf(
            Lines.greeting(1, 0, 7, false), Lines.greeting(3, 0, 20, false), Lines.greeting(0, 2, 15, false),
            Lines.greeting(0, 0, 10, false), Lines.greeting(0, 0, 23, true), Lines.PAIR_INTRO,
            Lines.unreachable(FailureKind.Unreachable),
        ) + FailureKind.entries.map { Lines.pairError(ApiResult.Failed(it, "")) }
        for (line in lines) assertTrue("'$line' has a non-ASCII character", line.all { it.code in 32..126 })
    }

    @Test
    fun noPairingMessageEverMentionsATokenOrAMoneyJoke() {
        for (kind in FailureKind.entries) {
            val line = Lines.pairError(ApiResult.Failed(kind, ""))
            assertFalse(line.contains("spd_"))
            assertTrue(line.isNotBlank())
        }
    }
}
