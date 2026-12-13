package ng.spectra.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import ng.spectra.app.data.AgentResponse
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AppDto
import ng.spectra.app.data.AppsResponse
import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.BrowserState
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.ComputerStateDto
import ng.spectra.app.data.FakeAgentGateway
import ng.spectra.app.data.FakeComputerGateway
import ng.spectra.app.data.FakeControlGateway
import ng.spectra.app.data.FakeFeedGateway
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.FakeLibraryGateway
import ng.spectra.app.data.FakeRoutinesGateway
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.FeedItemDto
import ng.spectra.app.data.FeedResponse
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.LibraryCounts
import ng.spectra.app.data.LibraryItemDto
import ng.spectra.app.data.LibraryResponse
import ng.spectra.app.data.PauseResponse
import ng.spectra.app.data.PersonaDto
import ng.spectra.app.data.RoutineDto
import ng.spectra.app.data.RoutinesResponse
import ng.spectra.app.data.RuleDto
import ng.spectra.app.data.RulesResponse
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.StepDto
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The new screens inside the whole app, over real view models and fake gateways: that Home reaches each of
 * them, that Back returns to where each was opened from, and that what is changed in one reaches the server's
 * gateway. Each screen has its own tests; this catches mistakes in the wiring between them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class NewScreensFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private val home = HomeResponse(
        1L, SpectraSummary("idle"), TodaySummary(0, 0, 0),
        listOf(ChannelDto("general", "#general", null, "Say hello whenever you like.", BadgeDto("count", "1"), "idle")),
    )
    private val gateway = FakeGateway(homeScript = listOf(ApiResult.Ok(home)))
    private val control = FakeControlGateway(
        rulesResult = ApiResult.Ok(RulesResponse(listOf(RuleDto("send_message", "Send a message", "ask")), "Rules apply to tasks and routines.")),
        appsResult = ApiResult.Ok(AppsResponse(listOf(AppDto("mail", "Mail", connected = true, via = "env", ceiling = "act")))),
        pauseResult = ApiResult.Ok(PauseResponse(paused = false)),
    )
    private val library = FakeLibraryGateway(
        ApiResult.Ok(
            LibraryResponse(
                listOf(LibraryItemDto(9, "document", "report.pdf", "application/pdf", 4096, "made", "general", "Quarterly numbers.", "a".repeat(32), 1)),
                false,
                LibraryCounts(all = 1, document = 1),
            ),
        ),
    )
    private val feed = FakeFeedGateway(
        ApiResult.Ok(FeedResponse(true, listOf(FeedItemDto(3, "Compare phone plans", "You said you are saving data.", "Compare three plans", "phones")), 2)),
    ).apply { startResult = ApiResult.Ok(41L) }
    private val routines = FakeRoutinesGateway(
        ApiResult.Ok(RoutinesResponse(listOf(RoutineDto(4, "Monday look", status = "active")))),
    ).apply { runResult = ApiResult.Ok(42L) }
    private val computer = FakeComputerGateway(ApiResult.Ok(ComputerStateDto(BrowserState(false))))
    private val agent = FakeAgentGateway(ApiResult.Ok(AgentResponse(PersonaDto("I am dry and kind.", 18, 8000), "Captain")))
    private val work = FakeWorkGateway().apply {
        runScript = listOf(
            ApiResult.Ok(
                RunDetailResponse(
                    RunDto(41, "Compare three plans", "waiting_approval", "Two steps", true, false, 0, true, listOf(StepDto(1, "Look", "pending"), StepDto(2, "Compare", "pending")), 0.0, 0.5, null, null, 1, 2),
                    emptyList(),
                    emptyList(),
                ),
            ),
        )
    }

    private fun start() {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    AppRoot(
                        TestGraph(
                            sessions, gateway, work = work, control = control, routines = routines, agent = agent,
                            feed = feed, library = library, computer = computer,
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        // The app opens on New chat; these flows start from Today, where the shortcuts are.
        compose.goToday()
    }

    private fun back() {
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
    }

    // Anything that is not in a scrolling list (the bottom bar, the chat, a menu) is tapped where it is.
    private fun tapTab(label: String) {
        compose.onNodeWithText(label).performClick()
        compose.waitForIdle()
    }

    private fun tap(label: String) {
        compose.onNodeWithText(label).performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test
    fun homePointsToIdeasLibraryRoutinesAndComputerAndBackComesHome() {
        start()
        tap("Library")
        compose.onNodeWithText("report.pdf").assertIsDisplayed()
        back()
        compose.onNodeWithText("Everything she's doing").assertIsDisplayed()

        tap("Routines")
        compose.onNodeWithText("Monday look").assertIsDisplayed()
        back()

        tap("Computer")
        compose.onNodeWithText("Take control to sign in").assertIsDisplayed()
        back()

        tap("Ideas")
        compose.onNodeWithText("Compare phone plans").assertIsDisplayed()
        back()
        compose.onNodeWithText("Everything she's doing").assertIsDisplayed()
    }

    @Test
    fun doingAnIdeaOpensItsPlanAndBackReturnsToTheIdeasNotHome() {
        start()
        tap("Ideas")
        tap("Do it")
        assertEquals(listOf(3L), feed.started)
        compose.onNodeWithText("THE PLAN, WAITING FOR YOU").assertIsDisplayed()
        back()
        compose.onNodeWithText("Ideas each morning").assertIsDisplayed()
    }

    @Test
    fun runningARoutineOpensItsTaskAndBackReturnsToRoutines() {
        start()
        tap("Routines")
        tap("Run now")
        assertEquals(listOf(4L), routines.ran)
        back()
        compose.onNodeWithText("Monday look").assertIsDisplayed()
    }

    @Test
    fun theHomePauseSwitchReachesTheServer() {
        start()
        compose.onNodeWithText("Pause her").performClick()
        compose.waitForIdle()
        assertEquals(listOf(true), control.pausedSet)
    }

    @Test
    fun settingsReachesControlAppsAndHerPersonalityAndWhatIsChangedReachesTheServer() {
        start()
        compose.openSettings()
        compose.settingsPage("Capabilities")
        tap("Rules and reset")
        compose.onNodeWithText("Send a message").assertIsDisplayed()
        tap("Hand off")
        assertEquals(listOf("send_message" to "handoff"), control.rulesSet)
        back()

        // Back from a screen Settings opened lands on the list of pages again.
        compose.settingsPage("Connections")
        tap("Connect apps")
        compose.onNodeWithText("Mail").assertIsDisplayed()
        tap("Draft only")
        assertEquals(listOf("mail" to "draft"), control.ceilingsSet)
        back()

        compose.settingsPage("Personality")
        compose.onNodeWithText("She is Spectra. The rest of her you can shape.").assertIsDisplayed()
        compose.onNodeWithContentDescription("How she is").performTextReplacement("Warm and patient.")
        tap("Save")
        assertEquals(listOf("Warm and patient."), agent.personas)
        back()
        compose.onNodeWithText("Settings").assertIsDisplayed()
    }

    @Test
    fun theChatOffersToAttachAndTheMenuListsTheFourWays() {
        start()
        compose.openMain()
        tapTab("Attach a picture, file or voice note")
        compose.onNodeWithText("Photo from gallery").assertIsDisplayed()
        compose.onNodeWithText("Take a photo").assertIsDisplayed()
        compose.onNodeWithText("File or document").assertIsDisplayed()
        compose.onNodeWithText("Voice note").assertIsDisplayed()
        tapTab("Cancel")
        assertEquals(0, compose.onAllNodesWithText("Photo from gallery").fetchSemanticsNodes().size)
    }
}
