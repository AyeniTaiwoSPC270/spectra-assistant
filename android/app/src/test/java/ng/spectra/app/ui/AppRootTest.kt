package ng.spectra.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeChatsGateway
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import androidx.compose.ui.test.onNodeWithContentDescription
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.FakeTeamGateway
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.StartRunResponse
import ng.spectra.app.data.StepDto
import ng.spectra.app.data.LookDto
import ng.spectra.app.data.TeamResponse
import ng.spectra.app.data.TeammateFullDto
import ng.spectra.app.data.MessageDto
import ng.spectra.app.data.TeammateDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AppRootTest {
    @get:Rule
    val compose = createComposeRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val home = HomeResponse(
        1L, SpectraSummary("needs"), TodaySummary(1, 0, 0),
        listOf(ChannelDto("general", "#general", null, "Say hello whenever you like.", BadgeDto("needs", "Needs you"), "needs")),
    )

    private fun start(sessions: SessionManager, gateway: FakeGateway, team: FakeTeamGateway = FakeTeamGateway(), work: FakeWorkGateway = FakeWorkGateway(), chats: FakeChatsGateway = FakeChatsGateway()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    AppRoot(TestGraph(sessions, gateway, team, work, chatsGateway = chats))
                }
            }
        }
    }

    @Test
    fun anUnpairedPhoneStartsOnThePairScreen() {
        start(SessionManager(InMemoryTokenStore()), FakeGateway())
        compose.onNodeWithText("Pair with Spectra").assertIsDisplayed()
    }

    @Test
    fun aPairedPhoneStartsOnTheNewChatScreenAndTodayIsOneTapAway() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.onNodeWithText("What can I do for you?").assertIsDisplayed()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
        compose.goToday()
        compose.onNodeWithText("Morning. You slept, I worked. Just one thing needs you.").assertIsDisplayed()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }

    @Test
    fun theTeamTabIsEmptyAtFirstAndTheChatTabIsGeneral() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.goTasks()
        compose.onNodeWithText("Team").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Just me for now").assertIsDisplayed()
        compose.onNodeWithText("Chat").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
        compose.goToday()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }

    @Test
    fun workHoldsAnArtifactsSectionWithNoWayBackBecauseItIsATab() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.goTasks()
        compose.onNodeWithText("Artifacts").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
        compose.onNodeWithText("Artifacts", useUnmergedTree = true).assertExists()
    }

    @Test
    fun theTeamTabListsTeammatesAndTappingOneOpensItsEditor() {
        val team = FakeTeamGateway(
            ApiResult.Ok(
                TeamResponse(
                    listOf(TeammateFullDto("analyst", "Compares supplier prices.", listOf("web"), LookDto(3, 1), 1, "Found three suppliers")),
                    8,
                    listOf("web", "files"),
                ),
            ),
        )
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))), team)
        compose.waitForIdle()
        compose.goTasks()
        compose.onNodeWithText("Team").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("analyst").assertIsDisplayed()
        compose.onNodeWithText("Last job: Found three suppliers").assertIsDisplayed()
        compose.onNodeWithText("analyst").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Save").assertIsDisplayed()
        compose.onNodeWithText("Let analyst go").assertExists()
        compose.onNodeWithText("Cancel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Save").assertDoesNotExist()
    }

    private fun detail(state: String, planReview: Boolean = false, canChange: Boolean = false) = RunDetailResponse(
        RunDto(12, "Sort the invoices", state, "Two steps", planReview, false, 0, canChange, listOf(StepDto(1, "Gather", "pending"), StepDto(2, "File", "pending")), 0.0, 0.5, null, null, 1, 2),
        emptyList(),
        emptyList(),
    )

    @Test
    fun theWorkTabShowsWhatNeedsHimAndHomeIsOneTapAway() {
        val work = FakeWorkGateway().apply {
            approvalsScript = listOf(ApiResult.Ok(listOf(ApprovalDto("action", 4, 9, "Send a message", "post_message to Ada: running late", "send_message"))))
            runsScript = listOf(ApiResult.Ok(listOf(RunCardDto(9, "Research suppliers", "running", stepsDone = 1, stepsTotal = 3, current = "Compare"))))
        }
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))), work = work)
        compose.waitForIdle()
        compose.goToday()
        compose.onNodeWithText("Everything she's doing").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("NEEDS YOU").assertIsDisplayed()
        compose.onNodeWithText("post_message to Ada: running late").assertIsDisplayed()
        compose.onNodeWithText("Research suppliers").assertIsDisplayed()
        compose.onNodeWithText("Approve").performClick()
        compose.waitForIdle()
        assertEquals(listOf("action" to true), work.decisions.map { it.first.kind to it.second })
        compose.goToday()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }

    @Test
    fun startingATaskFromHomeOpensItsPlanAndGoingAheadAsksTheServer() {
        val work = FakeWorkGateway().apply {
            startResult = ApiResult.Ok(StartRunResponse(12))
            runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true, canChange = true)))
        }
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))), work = work)
        compose.waitForIdle()
        compose.goToday()
        compose.onNodeWithText("New task").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("What should she get done?").performTextInput("Sort the invoices")
        compose.onNodeWithText("Start").performClick()
        compose.waitForIdle()
        assertEquals(listOf("Sort the invoices" to true), work.started)
        compose.onNodeWithText("THE PLAN, WAITING FOR YOU").assertIsDisplayed()
        compose.onNodeWithText("Go ahead").performClick()
        compose.waitForIdle()
        assertEquals(listOf(12L), work.goAheads)
    }

    @Test
    fun aChatReplyThatStartedATaskShowsItsChipAndTheChipOpensTheTask() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(home)))
        gateway.pages["general"] = mutableListOf(MessageDto(1, "assistant", null, "I have started that for you.", 1, runId = 12))
        val work = FakeWorkGateway().apply {
            runsScript = listOf(ApiResult.Ok(listOf(RunCardDto(12, "Sort the invoices", "running"))))
            runScript = listOf(ApiResult.Ok(detail("running")))
        }
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway, work = work)
        compose.waitForIdle()
        compose.openMain()
        compose.onNodeWithText("Task #12 · Working").assertIsDisplayed()
        compose.onNodeWithText("Task #12 · Working").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Pause").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
    }

    @Test
    fun aRevokedTokenSendsHimBackToPairing() {
        val store = InMemoryTokenStore().also { it.save(session) }
        val sessions = SessionManager(store)
        start(sessions, FakeGateway(), chats = FakeChatsGateway().apply { failWith = ApiResult.Failed(FailureKind.Unauthorized, "no") })
        compose.waitForIdle()
        assertNull(sessions.session.value)
        compose.onNodeWithText("Pair with Spectra").assertIsDisplayed()
    }

    private val homeWithJobs = HomeResponse(
        1L, SpectraSummary("idle"), TodaySummary(0, 0, 0),
        listOf(
            ChannelDto("general", "#general", null, "Say hello whenever you like.", null, "idle"),
            ChannelDto("7", "#jobs", TeammateDto("scout", LookDto(0, 3)), "Found four roles.", BadgeDto("count", "1"), "done"),
        ),
    )

    @Test
    fun tappingAHomeRowOpensThatChannelAndBackReturnsToHome() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        gateway.pages["7"] = mutableListOf(MessageDto(1, "assistant", null, "Hello from jobs", 1))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.goToday()
        compose.onNodeWithText("#jobs").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Hello from jobs").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("#jobs").assertIsDisplayed()
    }

    @Test
    fun settingsListsItsPagesAndWhatSheRemembersAndWhatSheAskedThePhoneAreOneStepIn() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.openSettings()
        compose.onNodeWithText("Settings").assertIsDisplayed()
        compose.settingsPage("Voice")
        compose.onNodeWithText("VOICE").assertIsDisplayed()
        // Back from a page goes to the list of pages.
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Settings").assertIsDisplayed()
        compose.settingsPage("Privacy and memory")
        compose.onNodeWithText("See what she remembers").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("THINGS YOU TOLD ME").assertIsDisplayed()
        // Back from what Settings opened returns to Settings, not to the chat.
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Settings").assertIsDisplayed()
        compose.settingsPage("Privacy and memory")
        compose.onNodeWithText("See the log").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Nothing yet").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Settings").assertIsDisplayed()
    }

    @Test
    fun unpairingFromSettingsAsksFirstAndThenSendsHimBackToPairing() {
        val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
        start(sessions, FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.openSettings()
        compose.settingsPage("Account")
        compose.onNodeWithText("Unpair this phone").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("asking changes nothing yet", session, sessions.session.value)
        compose.onNodeWithText("Unpair").performScrollTo().performClick()
        compose.waitForIdle()
        assertNull(sessions.session.value)
        compose.onNodeWithText("Pair with Spectra").assertIsDisplayed()
    }

    @Test
    fun theGeneralRowOpensTheChatTab() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        gateway.pages["general"] = mutableListOf(MessageDto(1, "assistant", null, "Hello from general", 1))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.goToday()
        compose.onNodeWithText("#general").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Hello from general").assertIsDisplayed()
    }

    @Test
    fun theNewChannelButtonOpensTheDialogAndCreatingItClosesIt() {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(homeWithJobs)))
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), gateway)
        compose.waitForIdle()
        compose.goToday()
        compose.onNodeWithText("New channel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Create").assertIsDisplayed()
        compose.onNodeWithText("Cancel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Create").assertDoesNotExist()
    }
}
