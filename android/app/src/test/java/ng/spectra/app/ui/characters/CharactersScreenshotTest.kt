package ng.spectra.app.ui.characters

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w420dp-h640dp-xxhdpi")
class CharactersScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, dark: Boolean) {
        compose.setContent {
            // 640 ms into the cycle: the boing is at the top of its jump and the glow is rising.
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark) {
                    Column(
                        Modifier.background(Spectra.colors.ground).padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(28.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            CharState.entries.take(4).forEach { Spectre(it, 72.dp) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            CharState.entries.drop(4).forEach { Spectre(it, 72.dp) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            listOf(CharState.Working, CharState.Needs, CharState.Done, CharState.Asleep, CharState.Oops)
                                .forEachIndexed { i, state -> Blob(i, i, "Teammate $i", state, 56.dp) }
                        }
                    }
                }
            }
        }
        compose.onRoot().captureRoboImage("build/shots/$name.png")
    }

    @Test
    fun light() = capture("characters-light", dark = false)

    @Test
    fun dark() = capture("characters-dark", dark = true)

    @Test
    fun everyStateHasAnAccessibleName() {
        compose.setContent {
            // Frozen like the other tests: a live clock loops forever and Compose would never go idle.
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false) {
                    Row { CharState.entries.forEach { Spectre(it, 40.dp) } }
                }
            }
        }
        CharState.entries.forEach { compose.onNodeWithContentDescription("Spectra, ${it.spoken}").assertExists() }
    }
}
