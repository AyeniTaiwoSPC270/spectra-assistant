package ng.spectra.app.ui.characters

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CharacterMotionTest {
    private val needs = CharState.Needs
    private fun near(expected: Float, actual: Float) = assertEquals(expected, actual, 0.02f)
    private fun at(fraction: Float) = fraction * CharacterMotion.NEEDS_CYCLE_MS

    @Test
    fun theBoingSquashesJumpsAndLandsHeavy() {
        near(1.13f, CharacterMotion.pose(needs, at(0.14f), false).scaleX)
        near(0.84f, CharacterMotion.pose(needs, at(0.14f), false).scaleY)
        near(13f, CharacterMotion.pose(needs, at(0.34f), false).lift)
        near(1.10f, CharacterMotion.pose(needs, at(0.54f), false).scaleX)
        near(0.88f, CharacterMotion.pose(needs, at(0.54f), false).scaleY)
    }

    @Test
    fun everyCycleStartsAtRest() {
        for (cycle in 0 until CharacterMotion.NEEDS_CYCLES) {
            assertEquals(Pose(), CharacterMotion.pose(needs, (cycle * CharacterMotion.NEEDS_CYCLE_MS).toFloat(), false))
        }
    }

    @Test
    fun theBoingStopsAfterTenCycles() {
        assertEquals(19_000, CharacterMotion.runMs(needs))
        assertEquals(Pose(), CharacterMotion.pose(needs, CharacterMotion.NEEDS_RUN_MS.toFloat(), false))
    }

    @Test
    fun theGlowPulsesThenHolds() {
        near(0.35f, CharacterMotion.glow(needs, 0f, false))
        near(0.85f, CharacterMotion.glow(needs, 1500f, false))
        near(0.35f, CharacterMotion.glow(needs, 3000f, false))
        assertEquals(CharacterMotion.GLOW_HELD, CharacterMotion.glow(needs, CharacterMotion.NEEDS_RUN_MS.toFloat(), false), 0f)
    }

    @Test
    fun onlyNeedsGlows() {
        for (state in CharState.entries.filter { it != needs }) assertEquals(0f, CharacterMotion.glow(state, 1500f, false), 0f)
    }

    @Test
    fun reducedMotionHoldsEveryStateStill() {
        for (state in CharState.entries) {
            for (clock in listOf(0f, 333f, 1234f)) assertEquals(Pose(), CharacterMotion.pose(state, clock, true))
        }
        assertEquals(CharacterMotion.GLOW_HELD, CharacterMotion.glow(needs, 700f, true), 0f)
    }

    @Test
    fun restingStatesStayWithinTheirRange() {
        for (i in 0..200) {
            val clock = i * 20f
            assertTrue(CharacterMotion.pose(CharState.Idle, clock, false).lift in -3.01f..3.01f)
            assertTrue(CharacterMotion.pose(CharState.Working, clock, false).lift in -1.51f..1.51f)
            assertTrue(CharacterMotion.pose(CharState.Done, clock, false).lift in -0.01f..6.01f)
        }
    }

    @Test
    fun theThreeDotsHopOneAfterAnother() {
        var differ = false
        for (i in 0..120) {
            val clock = i * 10f
            val values = (0..2).map { CharacterMotion.dotBounce(clock, it) }
            assertTrue(values.all { it in 0f..1f })
            if (values[0] != values[2]) differ = true
        }
        assertTrue("the dots never moved out of step", differ)
    }

    @Test
    fun onlyNeedsAndDoneStop() {
        for (state in CharState.entries) {
            if (state == needs || state == CharState.Done) assertNotNull(CharacterMotion.runMs(state)) else assertNull(CharacterMotion.runMs(state))
            assertTrue(CharacterMotion.periodMs(state) > 0)
        }
    }

    @Test
    fun theServerWordsMapToStates() {
        assertEquals(CharState.Needs, CharState.fromServer("needs"))
        assertEquals(CharState.Asleep, CharState.fromServer("asleep"))
        assertEquals(CharState.Idle, CharState.fromServer("something new"))
        assertEquals(CharState.Idle, CharState.fromServer(null))
    }
}
