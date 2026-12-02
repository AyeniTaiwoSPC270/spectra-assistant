package ng.spectra.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.Spectra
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
class NewChannelScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, state: NewChannelViewModel.State, onChoose: (String?) -> Unit = {}, onCreate: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    Box(Modifier.background(Spectra.colors.ground).padding(24.dp)) { NewChannelCard(state, {}, onChoose, onCreate, {}) }
                }
            }
        }
    }

    private val state = NewChannelViewModel.State(open = true, name = "jobs", teammates = listOf("scout", "tick"), chosen = "scout")

    @Test
    fun withTeammatesLight() {
        show(false, state)
        compose.onRoot().captureRoboImage("build/shots/newchannel-light.png")
    }

    @Test
    fun withAnErrorDark() {
        show(true, state.copy(error = "#jobs already exists."))
        compose.onRoot().captureRoboImage("build/shots/newchannel-error-dark.png")
    }

    @Test
    fun choosingATeammateAndCreatingCallBack() {
        val chosen = mutableListOf<String?>()
        var created = 0
        show(false, state.copy(chosen = null), onChoose = { chosen += it }, onCreate = { created += 1 })
        compose.onNodeWithText("tick").performClick()
        compose.onNodeWithText("None").performClick()
        compose.onNodeWithText("Create").performClick()
        assertEquals(listOf<String?>("tick", null), chosen)
        assertEquals(1, created)
    }
}
