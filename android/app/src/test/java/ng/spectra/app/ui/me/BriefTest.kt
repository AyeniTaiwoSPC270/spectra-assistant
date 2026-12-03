package ng.spectra.app.ui.me

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.BriefDto
import ng.spectra.app.data.BriefItemDto
import ng.spectra.app.data.BriefSectionDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeBriefGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val sample = BriefDto(
    generatedAt = 1,
    sections = listOf(
        BriefSectionDto("overnight", "While you slept", listOf(BriefItemDto("t1", "Task #15 finished: Compare suppliers", "it finished at 03:10", "task:15"))),
        BriefSectionDto(
            "inbox",
            "Inbox (read only, nothing sent)",
            listOf(BriefItemDto("m1", "Ada Obi: Invoice 22: can you confirm?", "it arrived at 18:10 and the subject looks like it needs an answer", "from:ada@example.com")),
        ),
        BriefSectionDto("followup", "Waiting on you", listOf(BriefItemDto("r1", "14:00 Call Ada", "you set this reminder", null))),
    ),
    notes = listOf("Google Calendar is not connected, so this is the calendar I keep myself."),
    muted = listOf("event:team standup"),
)

@OptIn(ExperimentalCoroutinesApi::class)
class BriefViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })

    @Test
    fun loadingShowsTheBriefAndAFailureShowsTheMessage() = runTest {
        val gateway = FakeBriefGateway(ApiResult.Ok(sample))
        val vm = BriefViewModel(gateway, sessions())
        vm.load()
        assertEquals(sample, (vm.ui.value as BriefUi.Ready).brief)
        gateway.briefResult = ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")
        vm.retry()
        assertEquals(BriefUi.Unreachable("I can't reach the server."), vm.ui.value)
    }

    @Test
    fun mutingAsksTheServerThenReadsTheBriefAgain() = runTest {
        val gateway = FakeBriefGateway(ApiResult.Ok(sample))
        val vm = BriefViewModel(gateway, sessions())
        vm.load()
        gateway.briefResult = ApiResult.Ok(sample.copy(muted = listOf("event:team standup", "from:ada@example.com")))
        vm.mute("from:ada@example.com")
        assertEquals(listOf("from:ada@example.com" to true), gateway.changes)
        assertEquals(2, gateway.briefCalls)
        assertEquals(2, (vm.ui.value as BriefUi.Ready).brief.muted.size)
        vm.unmute("event:team standup")
        assertEquals("event:team standup" to false, gateway.changes.last())
    }

    @Test
    fun aRefusedMuteKeepsTheBriefAndShowsWhy() = runTest {
        val gateway = FakeBriefGateway(ApiResult.Ok(sample)).apply { changeResult = ApiResult.Failed(FailureKind.Rejected, "Mute a sender, an event or a task.") }
        val vm = BriefViewModel(gateway, sessions())
        vm.load()
        vm.mute("garbage")
        val ready = vm.ui.value as BriefUi.Ready
        assertEquals("Mute a sender, an event or a task.", ready.error)
        assertEquals(sample, ready.brief)
        assertEquals(1, gateway.briefCalls)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        val vm = BriefViewModel(FakeBriefGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions)
        vm.load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class BriefScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: BriefUi, actions: BriefActions = BriefActions(), dark: Boolean = false) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { BriefScreen(ui, actions) }
            }
        }
    }

    @Test
    fun everyLineSaysWhyItIsThereAndTheNotesAreShown() {
        show(BriefUi.Ready(sample))
        compose.onNodeWithText("Because it finished at 03:10.").assertExists()
        compose.onNodeWithText("Because it arrived at 18:10 and the subject looks like it needs an answer.").assertExists()
        compose.onNodeWithText("Google Calendar is not connected, so this is the calendar I keep myself.").performScrollTo().assertExists()
        compose.onRoot().captureRoboImage("build/shots/brief-light.png")
    }

    @Test
    fun onlyItemsThatCanBeMutedGetAMuteButtonAndItMutesThatSource() {
        val muted = mutableListOf<String>()
        show(BriefUi.Ready(sample), BriefActions(onMute = { muted += it }))
        compose.onNodeWithText("Ada Obi: Invoice 22: can you confirm?").assertExists()
        // Three items, two with a source to mute: the reminder has none.
        assertEquals(2, compose.onAllNodesWithText("Mute this").fetchSemanticsNodes().size)
        compose.onAllNodesWithText("Mute this")[1].performClick()
        assertEquals(listOf("from:ada@example.com"), muted)
    }

    @Test
    fun mutedSourcesCanBeBroughtBack() {
        val back = mutableListOf<String>()
        show(BriefUi.Ready(sample), BriefActions(onUnmute = { back += it }), dark = true)
        compose.onNodeWithText("event:team standup").performScrollTo().assertExists()
        compose.onNodeWithText("Bring back").performScrollTo().performClick()
        assertEquals(listOf("event:team standup"), back)
        compose.onRoot().captureRoboImage("build/shots/brief-dark.png")
    }

    @Test
    fun aQuietDaySaysSo() {
        show(BriefUi.Ready(BriefDto()))
        compose.onNodeWithText("Nothing needs you and nothing ran overnight. A clear day.").assertExists()
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(BriefUi.Unreachable("I can't reach the server."), BriefActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertTrue(tried == 1)
    }
}
