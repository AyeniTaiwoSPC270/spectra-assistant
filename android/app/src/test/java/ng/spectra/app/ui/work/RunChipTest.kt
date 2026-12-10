package ng.spectra.app.ui.work

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class RunChipTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) { SpectraTheme(dark = false, bundledFonts = false) { content() } }
        }
    }

    @Test
    fun aKnownTaskShowsItsStatusItsGoalAndHowFarItHasGot() {
        val run = RunCardDto(7, "Compare three suppliers", "running", stepsDone = 2, stepsTotal = 4)
        var opened = 0
        show { RunChip(7, run, onClick = { opened += 1 }) }
        compose.onNodeWithText("Task #7 · Working").assertIsDisplayed()
        compose.onNodeWithText("Compare three suppliers").assertIsDisplayed()
        compose.onNodeWithText("2 of 4 steps").assertIsDisplayed()
        compose.onNodeWithContentDescription("Task number 7, Working, 2 of 4 steps. Open it.").performClick()
        assertEquals(1, opened)
    }

    @Test
    fun aTaskNotLoadedYetStillShowsItsNumberAndOpens() {
        var opened = 0
        show { RunChip(12, null, onClick = { opened += 1 }) }
        compose.onNodeWithText("Task #12").assertIsDisplayed()
        compose.onNodeWithContentDescription("Task number 12. Open it.").performClick()
        assertEquals(1, opened)
    }

    @Test
    fun aTaskWaitingForYouSaysSoInWordsNotJustColour() {
        val run = RunCardDto(9, "Send the invoice", "waiting_approval")
        show { RunChip(9, run, onClick = {}) }
        compose.onNodeWithText("Task #9 · Needs you").assertIsDisplayed()
    }
}
