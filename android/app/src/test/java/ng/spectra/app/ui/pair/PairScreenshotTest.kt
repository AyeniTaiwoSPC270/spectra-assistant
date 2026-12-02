package ng.spectra.app.ui.pair

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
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
class PairScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, state: PairViewModel.State, onSubmit: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    PairScreen(state, onAddress = {}, onCode = {}, onSubmit = onSubmit)
                }
            }
        }
    }

    @Test
    fun emptyLight() {
        show(false, PairViewModel.State())
        compose.onRoot().captureRoboImage("build/shots/pair-empty-light.png")
    }

    @Test
    fun errorDark() {
        show(true, PairViewModel.State("100.98.84.88", "AAAA-BBBB", error = "That code is wrong or has expired. Type /pair for a new one."))
        compose.onRoot().captureRoboImage("build/shots/pair-error-dark.png")
    }

    @Test
    fun theButtonSubmits() {
        var submits = 0
        show(false, PairViewModel.State("100.98.84.88", "K7QF-93MZ")) { submits += 1 }
        compose.onNodeWithText("Pair").performClick()
        assertEquals(1, submits)
    }

    @Test
    fun theButtonIsDisabledWhileBusy() {
        var submits = 0
        show(false, PairViewModel.State("100.98.84.88", "K7QF-93MZ", busy = true)) { submits += 1 }
        compose.onNodeWithText("Pairing").performClick()
        assertEquals(0, submits)
    }
}
