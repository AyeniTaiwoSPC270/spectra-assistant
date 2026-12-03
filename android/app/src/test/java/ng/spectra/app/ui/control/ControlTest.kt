package ng.spectra.app.ui.control

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ActivityDto
import ng.spectra.app.data.ActivityResponse
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeControlGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.PauseResponse
import ng.spectra.app.data.ResetCounts
import ng.spectra.app.data.ResetPreview
import ng.spectra.app.data.ResetResult
import ng.spectra.app.data.RuleDto
import ng.spectra.app.data.RulesResponse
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

private val rules = listOf(
    RuleDto("send_message", "Send a message", "ask"),
    RuleDto("shell_command", "Run a command on the server", "ask", locked = true, canFree = false, note = "Always asks. You can make it stricter but never looser."),
    RuleDto("payment", "Pay for something", "handoff", locked = true, canFree = false, fixed = true, note = "She never pays. She gets it ready and you tap."),
)

@OptIn(ExperimentalCoroutinesApi::class)
class ControlViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun gateway() = FakeControlGateway(rulesResult = ApiResult.Ok(RulesResponse(rules, "Rules apply to tasks and routines.")))
    private fun ready(vm: ControlViewModel) = vm.ui.value as ControlUi.Ready

    @Test
    fun loadingShowsTheRulesAndAFailureShowsTheMessageThenRetryRecovers() = runTest {
        val gateway = gateway()
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        assertEquals(rules, ready(vm).rules)
        assertEquals("Rules apply to tasks and routines.", ready(vm).scope)

        val failing = FakeControlGateway(rulesResult = ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server."))
        val second = ControlViewModel(failing, sessions())
        second.load()
        assertEquals(ControlUi.Unreachable("I can't reach the server."), second.ui.value)
        failing.rulesResult = ApiResult.Ok(RulesResponse(rules, ""))
        second.retry()
        assertTrue(second.ui.value is ControlUi.Ready)
    }

    @Test
    fun changingARuleAsksTheServerAndUpdatesThatRowWithoutReloading() = runTest {
        val gateway = gateway()
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.setMode("send_message", "free")
        assertEquals(listOf("send_message" to "free"), gateway.rulesSet)
        assertEquals("free", ready(vm).rules.first { it.id == "send_message" }.mode)
        assertEquals("ask", ready(vm).rules.first { it.id == "shell_command" }.mode)
        assertEquals("no reload", 1, gateway.rulesCalls)
        assertFalse(ready(vm).busy)
    }

    @Test
    fun aRowThatCanNeverBeLoosenedIsRefusedHereWithoutAskingTheServer() = runTest {
        val gateway = gateway()
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.setMode("shell_command", "free")
        assertTrue(gateway.rulesSet.isEmpty())
        assertEquals("That one can never be made looser. It stays as it is.", ready(vm).error)
        assertEquals("ask", ready(vm).rules.first { it.id == "shell_command" }.mode)
        vm.setMode("shell_command", "handoff")
        assertEquals("stricter is allowed", listOf("shell_command" to "handoff"), gateway.rulesSet)
    }

    @Test
    fun aFixedRowAndAnUnchangedChoiceNeverReachTheServer() = runTest {
        val gateway = gateway()
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.setMode("payment", "ask")
        vm.setMode("send_message", "ask")
        assertTrue(gateway.rulesSet.isEmpty())
        assertNull(ready(vm).error)
    }

    @Test
    fun aRefusalFromTheServerKeepsTheRowAndShowsItsWords() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Rejected, "That one can never be made looser.", "LOCKED_CLASS") }
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.setMode("send_message", "free")
        assertEquals("ask", ready(vm).rules.first { it.id == "send_message" }.mode)
        assertEquals("That one can never be made looser.", ready(vm).error)
        assertFalse(ready(vm).busy)
        vm.dismissMessage()
        assertNull(ready(vm).error)
    }

    @Test
    fun aResetShowsWhatWillGoFirstAndRemovesNothingUntilConfirmed() = runTest {
        val counts = ResetCounts(memories = 3, routines = 1)
        val gateway = gateway().apply { previewResult = ApiResult.Ok(ResetPreview("everything", counts)) }
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.askReset(ResetLevel.Everything)
        assertEquals(listOf("everything"), gateway.previewLevels)
        assertEquals(ResetFlow.Confirm("everything", counts), ready(vm).reset)
        assertTrue("nothing was removed", gateway.resetLevels.isEmpty())
        vm.cancelReset()
        assertNull(ready(vm).reset)
        assertTrue(gateway.resetLevels.isEmpty())
    }

    @Test
    fun confirmingResetsOnceReadsTheRulesAgainAndSaysItIsDone() = runTest {
        val gateway = gateway().apply {
            previewResult = ApiResult.Ok(ResetPreview("memory", ResetCounts(memories = 2)))
            resetResult = ApiResult.Ok(ResetResult("memory", ResetCounts(memories = 2)))
        }
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.confirmReset()
        assertTrue("with nothing asked for there is nothing to confirm", gateway.resetLevels.isEmpty())
        vm.askReset(ResetLevel.Memory)
        vm.confirmReset()
        vm.confirmReset()
        assertEquals("a second tap resets nothing more", listOf("memory"), gateway.resetLevels)
        assertEquals("the rules are read again", 2, gateway.rulesCalls)
        assertNull(ready(vm).reset)
        assertEquals("Done. She has forgotten what she learned.", ready(vm).notice)
    }

    @Test
    fun aFailedResetKeepsTheConfirmationSoHeCanTryAgainOrKeepEverything() = runTest {
        val gateway = gateway().apply {
            previewResult = ApiResult.Ok(ResetPreview("memory", ResetCounts(memories = 2)))
            resetResult = ApiResult.Failed(FailureKind.Server, "Something went wrong.")
        }
        val vm = ControlViewModel(gateway, sessions())
        vm.load()
        vm.askReset(ResetLevel.Memory)
        vm.confirmReset()
        assertTrue(ready(vm).reset is ResetFlow.Confirm)
        assertEquals("Something went wrong.", ready(vm).error)
        assertFalse(ready(vm).busy)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        val vm = ControlViewModel(FakeControlGateway(rulesResult = ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions)
        vm.load()
        assertNull(sessions.session.value)
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class PauseViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })

    @Test
    fun theSwitchIsHiddenUntilTheServerHasSaid() = runTest {
        val vm = PauseViewModel(FakeControlGateway(), sessions())
        assertFalse(vm.ui.value.loaded)
        vm.load()
        assertTrue(vm.ui.value.loaded)
        assertFalse(vm.ui.value.paused)
    }

    @Test
    fun pausingAndResumingGoThroughTheServerAndFollowItsAnswer() = runTest {
        val gateway = FakeControlGateway(pauseResult = ApiResult.Ok(PauseResponse(paused = false)))
        val vm = PauseViewModel(gateway, sessions())
        vm.load()
        assertFalse(vm.ui.value.paused)
        gateway.pauseResult = ApiResult.Ok(PauseResponse(paused = true, runsChanged = 1))
        vm.set(true)
        assertEquals(listOf(true), gateway.pausedSet)
        assertTrue(vm.ui.value.paused)
        assertFalse(vm.ui.value.busy)
        gateway.pauseResult = ApiResult.Ok(PauseResponse(paused = false))
        vm.set(false)
        assertEquals(listOf(true, false), gateway.pausedSet)
        assertFalse(vm.ui.value.paused)
    }

    @Test
    fun aFailureKeepsTheOldStateAndSaysWhy() = runTest {
        val gateway = FakeControlGateway(pauseResult = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server."))
        val vm = PauseViewModel(gateway, sessions())
        vm.set(true)
        assertFalse(vm.ui.value.paused)
        assertEquals("Cannot reach the server.", vm.ui.value.error)
        assertFalse(vm.ui.value.busy)
        vm.dismissError()
        assertNull(vm.ui.value.error)
    }

    @Test
    fun choosingWhatIsAlreadyTrueDoesNothing() = runTest {
        val gateway = FakeControlGateway()
        val vm = PauseViewModel(gateway, sessions())
        vm.set(false)
        assertTrue(gateway.pausedSet.isEmpty())
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class ActivityViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun entry(id: Long) = ActivityDto(id, 1_800_000_000_000 + id, "approved", "You said yes to: send a message $id.")

    @Test
    fun loadingShowsTheNewestAndMoreComesFromTheLastIdSeen() = runTest {
        val gateway = FakeControlGateway(activityResult = ApiResult.Ok(ActivityResponse(listOf(entry(9), entry(8)), hasMore = true)))
        val vm = ActivityViewModel(gateway, sessions())
        vm.load()
        assertEquals(listOf(9L, 8L), (vm.ui.value as ActivityUi.Ready).items.map { it.id })
        gateway.activityResult = ApiResult.Ok(ActivityResponse(listOf(entry(7)), hasMore = false))
        vm.loadMore()
        assertEquals(listOf<Long?>(null, 8L), gateway.activityBefore)
        val ready = vm.ui.value as ActivityUi.Ready
        assertEquals(listOf(9L, 8L, 7L), ready.items.map { it.id })
        assertFalse(ready.hasMore)
        vm.loadMore()
        assertEquals("nothing older, so no more asking", 2, gateway.activityBefore.size)
    }

    @Test
    fun aFailureWhileLoadingMoreKeepsWhatIsShown() = runTest {
        val gateway = FakeControlGateway(activityResult = ApiResult.Ok(ActivityResponse(listOf(entry(9)), hasMore = true)))
        val vm = ActivityViewModel(gateway, sessions())
        vm.load()
        gateway.activityResult = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        vm.loadMore()
        val ready = vm.ui.value as ActivityUi.Ready
        assertEquals(1, ready.items.size)
        assertEquals("Cannot reach the server.", ready.error)
    }

    @Test
    fun aFirstFailureIsUnreachableAndARevokedTokenSignsOut() = runTest {
        val vm = ActivityViewModel(FakeControlGateway(activityResult = ApiResult.Failed(FailureKind.Unreachable, "No.")), sessions())
        vm.load()
        assertEquals(ActivityUi.Unreachable("No."), vm.ui.value)
        val sessions = sessions()
        ActivityViewModel(FakeControlGateway(activityResult = ApiResult.Failed(FailureKind.Unauthorized, "No.")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ControlScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: ControlUi, actions: ControlActions = ControlActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { ControlScreen(ui, actions) }
            }
        }
    }

    @Test
    fun aRowThatCanBeLoosenedOffersThreeChoicesAndALockedOneOffersTwo() {
        show(ControlUi.Ready(rules, "Rules apply to tasks and routines."))
        assertEquals("only the send-a-message row", 1, compose.onAllNodesWithText("Act freely").fetchSemanticsNodes().size)
        // A chosen chip is drawn with a tick before its words, so look for the words inside.
        assertEquals("send and shell, not payment", 2, compose.onAllNodesWithText("Ask first", substring = true).fetchSemanticsNodes().size)
        assertEquals(2, compose.onAllNodesWithText("Hand off").fetchSemanticsNodes().size)
        compose.onNodeWithText("Always asks. You can make it stricter but never looser.").performScrollTo().assertExists()
        compose.onNodeWithText("She never pays. She gets it ready and you tap.").performScrollTo().assertExists()
    }

    @Test
    fun theScopeLineSaysWhatTheRulesCover() {
        show(ControlUi.Ready(rules, "Rules apply to tasks and routines."))
        compose.onNodeWithText("Choose what she may do on her own. Rules apply to tasks and routines.").assertExists()
    }

    @Test
    fun tappingAChoiceReportsTheRowAndTheMode() {
        val chosen = mutableListOf<Pair<String, String>>()
        show(ControlUi.Ready(rules, ""), ControlActions(onMode = { id, mode -> chosen += id to mode }))
        compose.onAllNodesWithText("Hand off")[0].performClick()
        compose.onNodeWithText("Act freely").performClick()
        assertEquals(listOf("send_message" to "handoff", "send_message" to "free"), chosen)
    }

    @Test
    fun startingOverOffersTwoLevelsAndTellsWhatStays() {
        val asked = mutableListOf<String>()
        show(ControlUi.Ready(rules, ""), ControlActions(onAskReset = { asked += it }))
        compose.onNodeWithText("Your chats, files, Library, pairing, connections and team always stay.").performScrollTo().assertExists()
        compose.onNodeWithText("Forget what she's learned").performScrollTo().performClick()
        compose.onNodeWithText("Reset everything").performScrollTo().performClick()
        assertEquals(listOf("memory", "everything"), asked)
    }

    @Test
    fun theConfirmationListsOnlyWhatThereIsAndWarnsItCannotBeUndone() {
        var confirmed = 0
        var kept = 0
        show(
            ControlUi.Ready(rules, "", reset = ResetFlow.Confirm("everything", ResetCounts(memories = 3, routines = 1, feed = 0))),
            ControlActions(onConfirmReset = { confirmed += 1 }, onCancelReset = { kept += 1 }),
        )
        compose.onNodeWithText("Reset everything she learned and set up?").performScrollTo().assertExists()
        compose.onNodeWithText("• 3 things she remembers").assertExists()
        compose.onNodeWithText("• 1 routine").assertExists()
        assertEquals(0, compose.onAllNodesWithText("ideas", substring = true).fetchSemanticsNodes().size)
        compose.onNodeWithText("This can't be undone", substring = true).assertExists()
        compose.onNodeWithText("Keep it all").performClick()
        compose.onNodeWithText("Yes, reset").performClick()
        assertEquals(1, kept)
        assertEquals(1, confirmed)
    }

    @Test
    fun anEmptyResetSaysThereIsNothingToRemove() {
        show(ControlUi.Ready(rules, "", reset = ResetFlow.Confirm("memory", ResetCounts())))
        compose.onNodeWithText("There is nothing to remove.").performScrollTo().assertExists()
        compose.onNodeWithText("Yes, forget").assertExists()
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(ControlUi.Unreachable("I can't reach the server."), ControlActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }

    @Test
    fun resetLinesNameOnlyWhatIsThere() {
        assertEquals(emptyList<String>(), resetLines(ResetCounts()))
        assertEquals(listOf("1 rule you set", "2 app limits you set"), resetLines(ResetCounts(rules = 1, ceilings = 2)))
    }
}
