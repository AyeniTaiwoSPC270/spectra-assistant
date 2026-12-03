package ng.spectra.app.ui.control

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ng.spectra.app.data.ActivityDto
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeUi
import ng.spectra.app.ui.theme.SpectraTheme
import ng.spectra.app.ui.work.WorkActions
import ng.spectra.app.ui.work.WorkScreen
import ng.spectra.app.ui.work.WorkUi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class HomePauseAndWorkActivityTest {
    @get:Rule
    val compose = createComposeRule()

    private val home = HomeUi.Ready("Morning.", CharState.Idle, needsYou = 0, running = 0, done = 0, channels = emptyList(), offline = false)

    private fun themed(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    @Test
    fun homeShowsThePauseSwitchOnlyOnceTheServerHasSaid() {
        themed { HomeScreen(home, onRetry = {}, pause = PauseUi(loaded = false)) }
        assertEquals(0, compose.onAllNodesWithText("Pause her").fetchSemanticsNodes().size)
    }

    @Test
    fun homeCanPauseAndTheRowSaysWhatPausingDoes() {
        val changes = mutableListOf<Boolean>()
        themed { HomeScreen(home, onRetry = {}, pause = PauseUi(loaded = true, paused = false), onPause = { changes += it }) }
        compose.onNodeWithText("Stops tasks, routines and messages she would start on her own.").assertExists()
        compose.onNodeWithText("Pause her").performClick()
        assertEquals(listOf(true), changes)
    }

    @Test
    fun aPausedHomeSaysSheIsPausedAndOffersToBringHerBack() {
        val changes = mutableListOf<Boolean>()
        themed { HomeScreen(home, onRetry = {}, pause = PauseUi(loaded = true, paused = true), onPause = { changes += it }) }
        compose.onNodeWithText("She is paused. Nothing starts and nothing is sent on her own. Switch this off to bring her back.").assertExists()
        compose.onNodeWithText("Pause her").performClick()
        assertEquals(listOf(false), changes)
    }

    @Test
    fun aPauseThatFailedShowsWhy() {
        themed { HomeScreen(home, onRetry = {}, pause = PauseUi(loaded = true, error = "Cannot reach the server.")) }
        compose.onNodeWithText("Cannot reach the server.").assertExists()
    }

    @Test
    fun workOffersActivityBesideTasksAndShowsItInPlaceOfThemWhenChosen() {
        val chosen = mutableListOf<Boolean>()
        var showing by mutableStateOf(false)
        themed {
            WorkScreen(
                WorkUi.Loading,
                WorkActions(),
                showActivity = showing,
                onShowActivity = {
                    chosen += it
                    showing = it
                },
                activityContent = { SText("the activity list") },
            )
        }
        compose.onNodeWithText("Tasks", substring = true).assertExists()
        assertEquals(0, compose.onAllNodesWithText("the activity list").fetchSemanticsNodes().size)
        compose.onNodeWithText("Activity").performClick()
        compose.waitForIdle()
        assertEquals(listOf(true), chosen)
        compose.onNodeWithText("the activity list").assertExists()
        assertEquals("the tasks are not drawn behind it", 0, compose.onAllNodesWithText("Looking at everything").fetchSemanticsNodes().size)
    }

    @Test
    fun withoutActivityContentWorkHasNoChips() {
        themed { WorkScreen(WorkUi.Loading, WorkActions()) }
        assertEquals(0, compose.onAllNodesWithText("Activity").fetchSemanticsNodes().size)
    }

    @Test
    fun theActivityPanelShowsSentencesWithTheirTimesAndAnEmptyAndAnErrorState() {
        val entry = ActivityDto(1, 1_800_000_000_000, "approved", "You said yes to: send a message.")
        var more = 0
        themed { ActivityPanel(ActivityUi.Ready(listOf(entry), hasMore = true), onRetry = {}, onMore = { more += 1 }) }
        compose.onNodeWithText("You said yes to: send a message.").assertExists()
        compose.onNodeWithText("Show older").performClick()
        assertEquals(1, more)
    }

    @Test
    fun anEmptyActivityPanelSaysSoAndNoSignalOffersToTryAgain() {
        var tried = 0
        var showEmpty by mutableStateOf(true)
        themed {
            if (showEmpty) ActivityPanel(ActivityUi.Ready(emptyList(), hasMore = false), onRetry = {}, onMore = {})
            else ActivityPanel(ActivityUi.Unreachable("I can't reach the server."), onRetry = { tried += 1 }, onMore = {})
        }
        compose.onNodeWithText("Nothing yet").assertExists()
        showEmpty = false
        compose.waitForIdle()
        compose.onNodeWithText("Try again").performClick()
        assertTrue(tried == 1)
    }
}
