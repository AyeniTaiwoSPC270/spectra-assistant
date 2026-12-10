package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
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
@Config(sdk = [34], qualifiers = "w380dp-h1000dp-xxhdpi")
class ComponentsScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val scout = ChannelRowModel("agent:scout", "#scout", "Found four new listings", TeammateModel("scout", 0, 3), CharState.Done, BadgeModel(BadgeKind.Count, "3"))
    private val general = ChannelRowModel("general", "#general", "Here is the plan.", null, CharState.Needs, BadgeModel(BadgeKind.Needs, "Needs you"))

    private fun themed(dark: Boolean, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS, content = content)
            }
        }
    }

    private fun board(dark: Boolean, name: String) {
        themed(dark) {
            Column(Modifier.background(Spectra.colors.ground).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                SpectrumBar()
                TopBar("Team", CharState.Working, onAvatar = {})
                TodayStrip(needsYou = 1, running = 2, done = 5)
                ChannelRow(general)
                ChannelRow(scout)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SpectraButton("Go ahead", onClick = {})
                    SpectraButton("Change it", onClick = {}, kind = ButtonKind.Secondary)
                }
                SpectraTextField(value = "", onValueChange = {}, label = "Server address", placeholder = "100.98.84.88")
                EmptyState("All quiet", "I tidied while you were out. Go be a person.")
                BottomNav(selected = Tab.Home, onSelect = {})
            }
        }
        compose.onRoot().captureRoboImage("build/shots/$name.png")
    }

    @Test
    fun light() = board(dark = false, name = "components-light")

    @Test
    fun dark() = board(dark = true, name = "components-dark")

    @Test
    fun aTappedButtonCallsBack() {
        var taps = 0
        themed(false) { SpectraButton("Go ahead", onClick = { taps += 1 }) }
        compose.onNodeWithText("Go ahead").performClick()
        assertEquals(1, taps)
    }

    @Test
    fun aDisabledButtonDoesNothing() {
        var taps = 0
        themed(false) { SpectraButton("Pair", onClick = { taps += 1 }, enabled = false) }
        compose.onNodeWithText("Pair").performClick()
        assertEquals(0, taps)
    }

    @Test
    fun todayTilesAreReadAsOneSentenceEach() {
        themed(false) { TodayStrip(needsYou = 1, running = 2, done = 5) }
        compose.onNodeWithContentDescription("1 Needs you").assertExists()
        compose.onNodeWithContentDescription("2 Running").assertExists()
        compose.onNodeWithContentDescription("5 Done").assertExists()
    }

    @Test
    fun bottomNavTellsWhichTabIsSelectedAndReportsTaps() {
        var selected by mutableStateOf(Tab.Home)
        themed(false) { BottomNav(selected, onSelect = { selected = it }) }
        compose.onNodeWithText("Home").assertIsSelected()
        compose.onNodeWithText("Chat").performClick()
        assertEquals(Tab.Chat, selected)
    }

    @Test
    fun allFourTabsFitTheWidthEachIsATouchTargetAndYouCanBeSelected() {
        var selected by mutableStateOf(Tab.Home)
        themed(false) { BottomNav(selected, onSelect = { selected = it }) }
        Tab.entries.forEach { tab ->
            compose.onNodeWithText(tab.label).assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        }
        compose.onNodeWithText("You").performClick()
        assertEquals(Tab.You, selected)
        compose.onNodeWithText("You").assertIsSelected()
        compose.onNodeWithText("Home").assertIsNotSelected()
    }
}
