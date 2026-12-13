package ng.spectra.app.ui

import android.content.Intent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.FakeShareGateway
import ng.spectra.app.data.FakeTeamGateway
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.MessageDto
import ng.spectra.app.data.Power
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.StartRunResponse
import ng.spectra.app.data.StepDto
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.share.FileReader
import ng.spectra.app.share.ShareItem
import ng.spectra.app.share.ShareParser
import ng.spectra.app.share.ShareViewModel
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The whole app at once, over real view models and fake gateways. Each screen has its own tests; this
 * one exists to catch mistakes in the wiring between them: a setting changed in Me reaching the New
 * task card, the same work state feeding Chat and the Everything screen, a share reaching the
 * channels Home knows.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AgenticFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private val prefs = InMemoryPreferences()

    private val home = HomeResponse(
        1L,
        SpectraSummary("needs"),
        TodaySummary(1, 0, 0),
        listOf(
            ChannelDto("general", "#general", null, "Say hello whenever you like.", BadgeDto("needs", "Needs you"), "needs"),
            ChannelDto("7", "#jobs", null, "Found four roles.", null, "idle"),
        ),
    )

    private val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(home))).also {
        it.pages["general"] = mutableListOf(MessageDto(1, "assistant", null, "I have started that for you.", 1, runId = 12))
    }
    private val team = FakeTeamGateway()
    private val work = FakeWorkGateway().apply {
        startResult = ApiResult.Ok(StartRunResponse(12))
        runsScript = listOf(ApiResult.Ok(listOf(RunCardDto(12, "Sort the invoices", "waiting_approval", waitingForPlan = true))))
        approvalsScript = listOf(ApiResult.Ok(listOf(ApprovalDto("plan", 12, 12, "Plan: Sort the invoices", "Two steps: gather, then file"))))
        runScript = listOf(
            ApiResult.Ok(
                RunDetailResponse(
                    RunDto(12, "Sort the invoices", "waiting_approval", "Two steps", true, false, 0, true, listOf(StepDto(1, "Gather", "pending"), StepDto(2, "File", "pending")), 0.0, 0.5, null, null, 1, 2),
                    emptyList(),
                    emptyList(),
                ),
            ),
        )
    }

    private fun back() {
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
    }

    private fun tap(label: String) {
        compose.onNodeWithText(label).performClick()
        compose.waitForIdle()
    }

    private fun startATask(goal: String) {
        tap("New task")
        compose.onNodeWithContentDescription("What should she get done?").performTextInput(goal)
        tap("Start")
    }

    @Test
    fun theWholeAppWorksTogether() {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    AppRoot(TestGraph(sessions, gateway, team, work, prefs))
                }
            }
        }
        compose.waitForIdle()
        compose.goToday()

        // Today has her greeting, the channels and the new task button.
        compose.onNodeWithText("Morning. You slept, I worked. Just one thing needs you.").assertIsDisplayed()
        compose.onNodeWithText("New task").assertIsDisplayed()

        // A task started with "show me the plan" on asks the server for a plan first, and opens on it.
        startATask("Sort the invoices")
        assertEquals(listOf("Sort the invoices" to true), work.started)
        compose.onNodeWithText("THE PLAN, WAITING FOR YOU").assertIsDisplayed()
        tap("Go ahead")
        assertEquals(listOf(12L), work.goAheads)
        back()

        // The Everything screen lists the same plan under what needs him.
        tap("Everything she's doing")
        compose.onNodeWithText("NEEDS YOU").assertIsDisplayed()
        compose.onNodeWithText("Plan: Sort the invoices").assertIsDisplayed()
        compose.goToday()

        // Her chat message that started the task carries a chip, and the chip opens that task.
        compose.openMain()
        compose.onNodeWithText("Task #12", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Task #12", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("THE PLAN, WAITING FOR YOU").assertIsDisplayed()
        back()

        // The Team tab makes a teammate.
        compose.goTasks()
        tap("Team")
        compose.onNodeWithText("Just me for now").assertIsDisplayed()
        tap("New teammate")
        compose.onNodeWithContentDescription("Name").performTextInput("scout")
        compose.onNodeWithContentDescription("What they are for").performTextInput("Finds supplier prices.")
        tap("Save")
        assertEquals(listOf("scout"), team.created.map { it.name })

        // Settings change what other screens read straight away.
        compose.openSettings()
        compose.settingsPage("Capabilities")
        compose.onNodeWithText("Set alarms").performScrollTo().performClick()
        compose.onNodeWithText("Show me the plan before a task starts").performScrollTo().performClick()
        compose.waitForIdle()
        back()
        compose.settingsPage("Voice")
        compose.onNodeWithText("Live").performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(prefs.powerOn(Power.Alarms))
        assertEquals(VoiceMode.Live, prefs.voiceMode)
        assertFalse(prefs.plansFirst)
        back()
        back()

        // So the next task starts without a plan review: the setting reached the New task card.
        compose.goToday()
        startATask("Book the venue")
        assertEquals("Book the venue" to false, work.started.last())
    }

    @Test
    fun aSharedLinkGoesToAChannelHomeKnowsAndCarriesTheNote() = runBlocking {
        val intent = Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, "https://example.com/a-good-read")
            .putExtra(Intent.EXTRA_SUBJECT, "A good read")
        val items = ShareParser.parse(intent, ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver)
        assertEquals(listOf<ShareItem>(ShareItem.Link("https://example.com/a-good-read", "A good read")), items)

        val shares = FakeShareGateway()
        val vm = ShareViewModel(shares, gateway, sessions, FileReader { null })
        vm.load(items)
        // The sheet offers exactly the channels Home shows, so a share can go to a topic channel.
        assertEquals(listOf("#general", "#jobs"), vm.state.value.targets.map { it.name })
        vm.choose("7")
        vm.onNote("Summarise this for me")
        vm.send()
        assertEquals(listOf(listOf("7", null, "https://example.com/a-good-read", "A good read", "Summarise this for me")), shares.texts)
        assertTrue(vm.state.value.sent)
    }
}
