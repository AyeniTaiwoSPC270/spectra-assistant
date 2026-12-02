package ng.spectra.app.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpectraColorsTest {
    private val themes = listOf("light" to LightColors, "dark" to DarkColors)

    private fun atLeast(min: Double, label: String, ratio: Double) =
        assertTrue("$label is %.2f but needs %.1f".format(ratio, min), ratio >= min)

    @Test
    fun everyTextPairReachesFourPointFive() {
        for ((name, c) in themes) {
            atLeast(4.5, "$name ink on ground", contrastRatio(c.ink, c.ground))
            atLeast(4.5, "$name ink on surface", contrastRatio(c.ink, c.surface))
            atLeast(4.5, "$name inkSoft on ground", contrastRatio(c.inkSoft, c.ground))
            atLeast(4.5, "$name inkSoft on surface", contrastRatio(c.inkSoft, c.surface))
            atLeast(4.5, "$name onPrimary on primary", contrastRatio(c.onPrimary, c.primary))
            atLeast(4.5, "$name onNeeds on needs", contrastRatio(c.onNeeds, c.needs))
            atLeast(4.5, "$name onDone on done", contrastRatio(c.onDone, c.done))
        }
    }

    @Test
    fun iconColoursReachThreeOnTheGround() {
        for ((name, c) in themes) {
            atLeast(3.0, "$name needs on ground", contrastRatio(c.needs, c.ground))
            atLeast(3.0, "$name done on ground", contrastRatio(c.done, c.ground))
            atLeast(3.0, "$name primary on ground", contrastRatio(c.primary, c.ground))
        }
    }

    @Test
    fun theLipIsDistinctFromThePrimaryItSitsUnder() {
        for ((name, c) in themes) atLeast(1.4, "$name lip against primary", contrastRatio(c.primaryLip, c.primary))
    }

    @Test
    fun fiveTeamHuesInEveryTheme() {
        for ((_, c) in themes) assertEquals(5, c.hues.size)
        assertEquals("hue() wraps round", LightColors.hues[4], LightColors.hue(9))
    }
}
