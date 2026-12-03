package ng.spectra.app.ui.feed

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeFeedGateway
import ng.spectra.app.data.FeedItemDto
import ng.spectra.app.data.FeedResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val plans = FeedItemDto(3, "Compare phone plans", "You said you are saving data.", "Compare three plans", "phones")
private val trip = FeedItemDto(4, "Plan a short trip", "You mentioned a free weekend.", "Plan a weekend trip", "travel")
private fun on(vararg items: FeedItemDto, left: Int = 2) = FeedResponse(enabled = true, items = items.toList(), refreshesLeft = left)

@OptIn(ExperimentalCoroutinesApi::class)
class FeedViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun ready(vm: FeedViewModel) = vm.ui.value as FeedUi.Ready

    @Test
    fun loadingShowsTheIdeasAndAFailureShowsTheMessage() = runTest {
        val vm = FeedViewModel(FakeFeedGateway(ApiResult.Ok(on(plans, trip))), sessions())
        vm.load()
        assertEquals(listOf(3L, 4L), ready(vm).items.map { it.id })
        assertTrue(ready(vm).enabled)
        val other = FeedViewModel(FakeFeedGateway(ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")), sessions())
        other.load()
        assertEquals(FeedUi.Unreachable("I can't reach the server."), other.ui.value)
    }

    @Test
    fun anOffFeedLoadsAsOffWithNothingAskedOfTheModel() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(FeedResponse(enabled = false, items = emptyList(), refreshesLeft = 3)))
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        assertFalse(ready(vm).enabled)
        vm.refresh()
        assertEquals("a refresh is not allowed while ideas are off", 0, gateway.refreshes)
    }

    @Test
    fun likingKeepsTheIdeaAndTurningItDownTakesItOffTheList() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans, trip)))
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.vote(3, up = true)
        assertEquals("liked", ready(vm).items.first { it.id == 3L }.status)
        vm.vote(4, up = false)
        assertEquals(listOf(3L), ready(vm).items.map { it.id })
        assertEquals(listOf(3L to true, 4L to false), gateway.votes)
        vm.vote(99, up = true)
        assertEquals(2, gateway.votes.size)
    }

    @Test
    fun notNowTakesTheIdeaOffTheList() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans, trip)))
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.dismiss(3)
        assertEquals(listOf(3L), gateway.dismissed)
        assertEquals(listOf(4L), ready(vm).items.map { it.id })
    }

    @Test
    fun doingAnIdeaStartsItAndHandsTheTaskToTheScreenOnce() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans, trip))).apply { startResult = ApiResult.Ok(41L) }
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.start(3)
        assertEquals(listOf(3L), gateway.started)
        assertEquals(41L, ready(vm).startedRun)
        assertEquals(listOf(4L), ready(vm).items.map { it.id })
        vm.consumeStarted()
        assertNull(ready(vm).startedRun)
    }

    @Test
    fun anIdeaThatCannotStartStaysAndSaysWhy() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans))).apply { startResult = ApiResult.Failed(FailureKind.Rejected, "That idea is not available any more.") }
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.start(3)
        assertEquals(listOf(3L), ready(vm).items.map { it.id })
        assertEquals("That idea is not available any more.", ready(vm).error)
        assertNull(ready(vm).startedRun)
        assertFalse(ready(vm).busy)
        vm.dismissMessage()
        assertNull(ready(vm).error)
    }

    @Test
    fun askingForIdeasReadsTheListAgainAndSaysHowManyCame() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans, left = 2))).apply { refreshResult = ApiResult.Ok(1) }
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        gateway.feedResult = ApiResult.Ok(on(plans, trip, left = 1))
        vm.refresh()
        assertEquals(1, gateway.refreshes)
        assertEquals(2, ready(vm).items.size)
        assertEquals(1, ready(vm).refreshesLeft)
        assertEquals("One new idea.", ready(vm).notice)
        gateway.refreshResult = ApiResult.Ok(0)
        vm.refresh()
        assertEquals("Nothing new for now.", ready(vm).notice)
        gateway.refreshResult = ApiResult.Ok(3)
        vm.refresh()
        assertEquals("3 new ideas.", ready(vm).notice)
    }

    @Test
    fun noRefreshesLeftMeansNoAsk() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans, left = 0)))
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.refresh()
        assertEquals(0, gateway.refreshes)
    }

    @Test
    fun aRefusedRefreshShowsTheLimitMessage() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(on(plans))).apply { refreshResult = ApiResult.Failed(FailureKind.Locked, "That is enough refreshes for today.", "REFRESH_LIMIT") }
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        vm.refresh()
        assertEquals("That is enough refreshes for today.", ready(vm).error)
    }

    @Test
    fun theSwitchTurnsIdeasOnAndOffAndReadsTheListAgain() = runTest {
        val gateway = FakeFeedGateway(ApiResult.Ok(FeedResponse(enabled = false, items = emptyList(), refreshesLeft = 3)))
        val vm = FeedViewModel(gateway, sessions())
        vm.load()
        gateway.feedResult = ApiResult.Ok(on(plans))
        vm.setEnabled(true)
        assertEquals(listOf(true), gateway.switched)
        assertTrue(ready(vm).enabled)
        assertEquals(2, gateway.feedCalls)
        vm.setEnabled(true)
        assertEquals("already on, so nothing is sent", 1, gateway.switched.size)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        FeedViewModel(FakeFeedGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class FeedScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: FeedUi, actions: FeedActions = FeedActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { FeedScreen(ui, actions) }
            }
        }
    }

    @Test
    fun offIdeasSayTheyAreOffAndOfferTheSwitch() {
        val switched = mutableListOf<Boolean>()
        show(FeedUi.Ready(enabled = false, items = emptyList(), refreshesLeft = 3), FeedActions(onEnabled = { switched += it }))
        compose.onNodeWithText("Ideas are off").assertExists()
        compose.onNodeWithText("Switch ideas on").performClick()
        assertEquals(listOf(true), switched)
    }

    @Test
    fun anIdeaShowsItsReasonAndPromisesTheShowingOfThePlan() {
        show(FeedUi.Ready(true, listOf(plans), 2))
        compose.onNodeWithText("Compare phone plans").assertExists()
        compose.onNodeWithText("You said you are saving data.").assertExists()
        compose.onNodeWithText("She'll show you the plan first.").assertExists()
    }

    @Test
    fun theFourThingsHeCanDoWithAnIdeaReportItsId() {
        val log = mutableListOf<String>()
        show(
            FeedUi.Ready(true, listOf(plans), 2),
            FeedActions(
                onDoIt = { log += "do $it" },
                onLike = { log += "like $it" },
                onDislike = { log += "dislike $it" },
                onDismissIdea = { log += "later $it" },
            ),
        )
        compose.onNodeWithText("Do it").performClick()
        compose.onNodeWithText("Good idea").performClick()
        compose.onNodeWithText("Not for me").performClick()
        compose.onNodeWithText("Not now").performClick()
        assertEquals(listOf("do 3", "like 3", "dislike 3", "later 3"), log)
    }

    @Test
    fun aLikedIdeaSaysSoInsteadOfOfferingTheThumbAgain() {
        show(FeedUi.Ready(true, listOf(plans.copy(status = "liked")), 2))
        compose.onNodeWithText("✓ Liked").assertExists()
        assertEquals(0, compose.onAllNodesWithText("Good idea").fetchSemanticsNodes().size)
    }

    @Test
    fun askingForMoreShowsHowManyAsksAreLeftAndStopsWhenThereAreNone() {
        var asked = 0
        show(FeedUi.Ready(true, emptyList(), 2), FeedActions(onRefresh = { asked += 1 }))
        compose.onNodeWithText("No ideas right now. Ask for some, or check back tomorrow morning.").assertExists()
        compose.onNodeWithText("2 more asks today.").performScrollTo().assertExists()
        compose.onNodeWithText("Ask for ideas now").performScrollTo().performClick()
        assertEquals(1, asked)
    }

    @Test
    fun withNoAsksLeftTheLineSaysSoAndTheButtonDoesNothing() {
        var asked = 0
        show(FeedUi.Ready(true, emptyList(), 0), FeedActions(onRefresh = { asked += 1 }))
        compose.onNodeWithText("That is enough asking for today.").performScrollTo().assertExists()
        compose.onNodeWithText("Ask for ideas now").performScrollTo().performClick()
        assertEquals(0, asked)
    }

    @Test
    fun theSwitchCanTurnIdeasOff() {
        val switched = mutableListOf<Boolean>()
        show(FeedUi.Ready(true, emptyList(), 2), FeedActions(onEnabled = { switched += it }))
        compose.onNodeWithText("Ideas each morning").performClick()
        assertEquals(listOf(false), switched)
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(FeedUi.Unreachable("I can't reach the server."), FeedActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }
}
