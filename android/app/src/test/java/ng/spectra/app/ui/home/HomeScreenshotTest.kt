package ng.spectra.app.ui.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.BadgeKind
import ng.spectra.app.ui.components.BadgeModel
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.TeammateModel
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
class HomeScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val ready = HomeUi.Ready(
        greeting = "Morning. You slept, I worked. Just one thing needs you.",
        spectra = CharState.Needs,
        needsYou = 1,
        running = 2,
        done = 5,
        channels = listOf(
            ChannelRowModel("agent:postie", "#inbox", "3 replies drafted", TeammateModel("postie", 2, 2), CharState.Done, BadgeModel(BadgeKind.Count, "3")),
            ChannelRowModel("agent:scout", "#jobs", "Reading 12 new listings", TeammateModel("scout", 0, 3), CharState.Working, null),
            ChannelRowModel("agent:hands", "#errands", "Basket is ready", TeammateModel("hands", 4, 0), CharState.Needs, BadgeModel(BadgeKind.Needs, "Your tap")),
        ),
        offline = false,
    )

    private fun show(dark: Boolean, ui: HomeUi, onRetry: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { HomeScreen(ui, onRetry) }
            }
        }
    }

    @Test
    fun readyLight() {
        show(false, ready)
        compose.onRoot().captureRoboImage("build/shots/home-ready-light.png")
    }

    @Test
    fun readyDark() {
        show(true, ready)
        compose.onRoot().captureRoboImage("build/shots/home-ready-dark.png")
    }

    @Test
    fun offlineWithOldNumbersDark() {
        show(true, ready.copy(offline = true, spectra = CharState.Idle, needsYou = 0))
        compose.onRoot().captureRoboImage("build/shots/home-offline-dark.png")
    }

    @Test
    fun unreachableLight() {
        show(false, HomeUi.Unreachable("I cannot reach home. I will keep trying and tell you when I do."))
        compose.onRoot().captureRoboImage("build/shots/home-unreachable-light.png")
    }

    @Test
    fun loadingDark() {
        show(true, HomeUi.Loading)
        compose.onRoot().captureRoboImage("build/shots/home-loading-dark.png")
    }

    @Test
    fun theTryAgainButtonRetries() {
        var retries = 0
        show(false, HomeUi.Unreachable("I cannot reach home.")) { retries += 1 }
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, retries)
    }
}
