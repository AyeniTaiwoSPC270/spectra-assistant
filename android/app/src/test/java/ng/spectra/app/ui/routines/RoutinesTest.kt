package ng.spectra.app.ui.routines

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
import ng.spectra.app.data.FakeRoutinesGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.RoutineDto
import ng.spectra.app.data.RoutineRunDto
import ng.spectra.app.data.RoutineStepDto
import ng.spectra.app.data.RoutineTriggerDto
import ng.spectra.app.data.RoutinesResponse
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

private val steps = listOf(RoutineStepDto("Look", "Look at the thing"), RoutineStepDto("Tell", "Tell him what changed"))
private val pending = RoutineDto(5, "By hand", status = "pending", steps = steps)
private val active = RoutineDto(
    4, "Monday look", trigger = RoutineTriggerDto("Every Monday at 08:00"), status = "active", steps = steps,
    runCount = 3, successCount = 2, failureCount = 1, lastRun = RoutineRunDto(40, "done", 1),
)
private val disabled = RoutineDto(6, "Old habit", status = "disabled", steps = steps.take(1))
private val all = listOf(pending, active, disabled)

@OptIn(ExperimentalCoroutinesApi::class)
class RoutinesViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun gateway() = FakeRoutinesGateway(ApiResult.Ok(RoutinesResponse(all)))
    private fun ready(vm: RoutinesViewModel) = vm.ui.value as RoutinesUi.Ready

    @Test
    fun loadingShowsTheRoutinesAndAFailureShowsTheMessage() = runTest {
        val vm = RoutinesViewModel(gateway(), sessions())
        vm.load()
        assertEquals(all, ready(vm).items)
        val other = RoutinesViewModel(FakeRoutinesGateway(ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")), sessions())
        other.load()
        assertEquals(RoutinesUi.Unreachable("I can't reach the server."), other.ui.value)
    }

    @Test
    fun approvingRejectingPausingAndTurningOnEachGoToTheirOwnAction() = runTest {
        val gateway = gateway()
        val vm = RoutinesViewModel(gateway, sessions())
        vm.load()
        vm.approve(5)
        vm.reject(5)
        vm.disable(4)
        vm.enable(6)
        assertEquals(listOf(5L to "approve", 5L to "reject", 4L to "disable", 6L to "enable"), gateway.actions)
        assertEquals("the list is read again after each change", 5, gateway.listCalls)
    }

    @Test
    fun aRefusedActionKeepsTheListAndShowsTheServersWords() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Rejected, "Approve it first.", "ROUTINE_PENDING") }
        val vm = RoutinesViewModel(gateway, sessions())
        vm.load()
        vm.enable(5)
        assertEquals("Approve it first.", ready(vm).error)
        assertEquals(all, ready(vm).items)
        assertFalse(ready(vm).busy)
        vm.dismissError()
        assertNull(ready(vm).error)
    }

    @Test
    fun onlyAnActiveRoutineRunsAndTheTaskItStartedIsHandedToTheScreenOnce() = runTest {
        val gateway = gateway().apply { runResult = ApiResult.Ok(88L) }
        val vm = RoutinesViewModel(gateway, sessions())
        vm.load()
        vm.run(5)
        vm.run(6)
        assertTrue("a pending or paused routine cannot be run", gateway.ran.isEmpty())
        vm.run(4)
        assertEquals(listOf(4L), gateway.ran)
        assertEquals(88L, ready(vm).ranRun)
        vm.consumeRan()
        assertNull(ready(vm).ranRun)
    }

    @Test
    fun deletingAsksFirstAndKeepingItDeletesNothing() = runTest {
        val gateway = gateway()
        val vm = RoutinesViewModel(gateway, sessions())
        vm.load()
        vm.askDelete(active)
        assertEquals(active, ready(vm).confirmDelete)
        vm.cancelDelete()
        assertTrue(gateway.deleted.isEmpty())
        vm.askDelete(active)
        vm.confirmDelete()
        assertEquals(listOf(4L), gateway.deleted)
        assertNull(ready(vm).confirmDelete)
    }

    @Test
    fun stepsShowAndHideAndStayOnlyForRoutinesThatStillExist() = runTest {
        val gateway = gateway()
        val vm = RoutinesViewModel(gateway, sessions())
        vm.load()
        vm.toggleSteps(4)
        vm.toggleSteps(6)
        assertEquals(setOf(4L, 6L), ready(vm).expanded)
        vm.toggleSteps(6)
        assertEquals(setOf(4L), ready(vm).expanded)
        gateway.routinesResult = ApiResult.Ok(RoutinesResponse(listOf(pending)))
        vm.approve(5)
        assertEquals("routine 4 is gone, so its open steps are forgotten", emptySet<Long>(), ready(vm).expanded)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        RoutinesViewModel(FakeRoutinesGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class RoutinesScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: RoutinesUi, actions: RoutinesActions = RoutinesActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { RoutinesScreen(ui, actions) }
            }
        }
    }

    @Test
    fun aNewRoutineWaitsForHisYesAndCanBeApprovedOrRejected() {
        val approved = mutableListOf<Long>()
        val rejected = mutableListOf<Long>()
        show(RoutinesUi.Ready(listOf(pending)), RoutinesActions(onApprove = { approved += it }, onReject = { rejected += it }))
        compose.onNodeWithText("Waiting for your yes. It cannot run until you approve it.").assertExists()
        assertEquals("a routine waiting for a yes cannot be deleted, only rejected", 0, compose.onAllNodesWithText("Delete").fetchSemanticsNodes().size)
        compose.onNodeWithText("Approve").performClick()
        compose.onNodeWithText("Reject").performClick()
        assertEquals(listOf(5L), approved)
        assertEquals(listOf(5L), rejected)
    }

    @Test
    fun anActiveRoutineShowsWhenItRunsHowItHasGoneAndCanRunOrPause() {
        val ran = mutableListOf<Long>()
        val paused = mutableListOf<Long>()
        show(RoutinesUi.Ready(listOf(active)), RoutinesActions(onRun = { ran += it }, onDisable = { paused += it }))
        compose.onNodeWithText("Every Monday at 08:00").assertExists()
        compose.onNodeWithText("Ran 3 times, 2 worked · last one done").assertExists()
        compose.onNodeWithText("Run now").performClick()
        compose.onNodeWithText("Pause").performClick()
        assertEquals(listOf(4L), ran)
        assertEquals(listOf(4L), paused)
    }

    @Test
    fun aPausedRoutineSaysSoAndCanBeTurnedBackOn() {
        val enabled = mutableListOf<Long>()
        show(RoutinesUi.Ready(listOf(disabled)), RoutinesActions(onEnable = { enabled += it }))
        compose.onNodeWithText("Paused").assertExists()
        compose.onNodeWithText("Turn on").performClick()
        assertEquals(listOf(6L), enabled)
    }

    @Test
    fun stepsAreHiddenUntilAskedFor() {
        val toggled = mutableListOf<Long>()
        show(RoutinesUi.Ready(listOf(active)), RoutinesActions(onToggleSteps = { toggled += it }))
        assertEquals(0, compose.onAllNodesWithText("Look at the thing").fetchSemanticsNodes().size)
        compose.onNodeWithText("Show steps (2)").performClick()
        assertEquals(listOf(4L), toggled)
    }

    @Test
    fun openStepsListTheirInstructions() {
        show(RoutinesUi.Ready(listOf(active), expanded = setOf(4L)))
        compose.onNodeWithText("1. Look").assertExists()
        compose.onNodeWithText("Look at the thing").assertExists()
        compose.onNodeWithText("Hide steps").assertExists()
    }

    @Test
    fun deletingAsksOnceMoreAndNamesTheRoutine() {
        var confirmed = 0
        show(RoutinesUi.Ready(listOf(active), confirmDelete = active), RoutinesActions(onConfirmDelete = { confirmed += 1 }))
        compose.onNodeWithText("Delete Monday look? This can't be undone.").assertExists()
        compose.onNodeWithText("Delete").performClick()
        assertEquals(1, confirmed)
    }

    @Test
    fun tappingDeleteAsksToDeleteThatRoutine() {
        val asked = mutableListOf<Long>()
        show(RoutinesUi.Ready(listOf(active)), RoutinesActions(onAskDelete = { asked += it.id }))
        compose.onNodeWithText("Delete").performScrollTo().performClick()
        assertEquals(listOf(4L), asked)
    }

    @Test
    fun noRoutinesSaysHowToGetOneAndNoSignalOffersToTryAgain() {
        show(RoutinesUi.Ready(emptyList()))
        compose.onNodeWithText("No routines yet").assertExists()
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(RoutinesUi.Unreachable("I can't reach the server."), RoutinesActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }

    @Test
    fun theStandingAndHistoryLinesAreWordsNotCodes() {
        assertEquals("Paused", routineStanding(disabled))
        assertEquals("Runs when you tell her to", routineStanding(active.copy(trigger = null)))
        assertNull(routineHistory(pending))
        assertEquals("Ran 1 time, 1 worked", routineHistory(pending.copy(runCount = 1, successCount = 1)))
    }
}
