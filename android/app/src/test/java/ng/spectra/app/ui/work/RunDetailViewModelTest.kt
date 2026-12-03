package ng.spectra.app.ui.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.RunActionDto
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.RunEventDto
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.StepDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RunDetailViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)
    private val steps = listOf(StepDto(1, "Search", "pending"), StepDto(2, "Book", "pending"))

    private fun detail(
        state: String,
        planReview: Boolean = false,
        planApproved: Boolean = false,
        canChange: Boolean = false,
        cost: Double? = 0.012,
        actions: List<RunActionDto> = emptyList(),
    ) = RunDetailResponse(
        RunDto(7, "Plan the trip", state, "Two steps", planReview, planApproved, 0, canChange, steps, cost, 0.5, null, null, 1, 2),
        listOf(RunEventDto(1, "created"), RunEventDto(2, "planned")),
        actions,
    )

    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    private fun vm(gateway: FakeWorkGateway, sessions: SessionManager = sessions()) =
        RunDetailViewModel(gateway, { bus }, sessions, 7)

    private fun ready(vm: RunDetailViewModel) = vm.ui.value as RunDetailUi.Ready

    @Test
    fun aPlanWaitingForAGoAheadCanBeApprovedChangedOrStoppedButNotPaused() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true, canChange = true))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val state = ready(vm)
        assertTrue(state.canGoAhead)
        assertTrue(state.canChange)
        assertFalse(state.canPause)
        assertFalse(state.canResume)
        assertTrue(state.canStop)
        assertEquals("$0.012 of $0.50", state.costLine)
        assertEquals(2, state.eventCount)
    }

    @Test
    fun aFailedTaskCanBeTriedAgainAndThatAsksTheServerToResumeIt() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("failed")), ApiResult.Ok(detail("running"))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(ready(vm).canRetry)
        assertFalse("a failed task has nothing to pause or stop", ready(vm).canStop)
        vm.resume()
        runCurrent()
        assertEquals(listOf(7L), gateway.resumes)
    }

    @Test
    fun aRunningTaskCanBePausedAndAPausedOneResumedButAnUnapprovedPlanCannot() = runTest {
        val gateway = FakeWorkGateway().apply {
            runScript = listOf(ApiResult.Ok(detail("running")), ApiResult.Ok(detail("paused")), ApiResult.Ok(detail("paused", planReview = true)), ApiResult.Ok(detail("done", cost = null)))
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(ready(vm).canPause)
        assertFalse(ready(vm).canResume)
        vm.retry()
        advanceTimeBy(400)
        runCurrent()
        assertTrue(ready(vm).canResume)
        vm.retry()
        advanceTimeBy(400)
        runCurrent()
        assertFalse("a plan nobody approved cannot be resumed round the review", ready(vm).canResume)
        vm.retry()
        advanceTimeBy(400)
        runCurrent()
        assertFalse(ready(vm).canStop)
        assertEquals("Cost unknown", ready(vm).costLine)
    }

    @Test
    fun goingAheadAsksTheServerAndLooksAgain() = runTest {
        val gateway = FakeWorkGateway().apply {
            runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true)), ApiResult.Ok(detail("queued", planReview = true, planApproved = true)))
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.goAhead()
        runCurrent()
        assertEquals(listOf(7L), gateway.goAheads)
        advanceTimeBy(400)
        runCurrent()
        assertFalse(ready(vm).canGoAhead)
    }

    @Test
    fun changingNeedsANoteAndSendsItThenClosesTheField() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true, canChange = true))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.openChange()
        assertTrue(ready(vm).changing)
        vm.change()
        assertEquals("Say what should be different.", ready(vm).error)
        assertTrue(gateway.changes.isEmpty())
        vm.onNote("  Skip the booking  ")
        assertNull(ready(vm).error)
        vm.change()
        runCurrent()
        assertEquals(listOf(7L to "Skip the booking"), gateway.changes)
        assertFalse(ready(vm).changing)
        assertEquals("", ready(vm).note)
    }

    @Test
    fun theChangeFieldOnlyOpensWhenTheServerAllowsAChange() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true, canChange = false))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.openChange()
        assertFalse(ready(vm).changing)
    }

    @Test
    fun stoppingAsksFirstAndOnlyThenStops() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("running"))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.confirmStop()
        assertTrue("nothing asked yet", gateway.stops.isEmpty())
        vm.askStop()
        assertTrue(ready(vm).confirmStop)
        vm.cancelStop()
        assertFalse(ready(vm).confirmStop)
        vm.askStop()
        vm.confirmStop()
        runCurrent()
        assertEquals(listOf(7L), gateway.stops)
    }

    @Test
    fun pausingAndResumingCallTheServer() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("running"))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.pause()
        runCurrent()
        vm.resume()
        runCurrent()
        assertEquals(listOf(7L), gateway.pauses)
        assertEquals(listOf(7L), gateway.resumes)
    }

    @Test
    fun aRefusedActionShowsTheServersWordsAndKeepsTheScreen() = runTest {
        val gateway = FakeWorkGateway().apply {
            runScript = listOf(ApiResult.Ok(detail("waiting_approval", planReview = true)))
            controlResult = ApiResult.Failed(FailureKind.Rejected, "That plan is not waiting for a go-ahead.", "NO_PLAN_WAITING")
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.goAhead()
        runCurrent()
        assertEquals("That plan is not waiting for a go-ahead.", ready(vm).error)
        assertFalse(ready(vm).busy)
    }

    @Test
    fun onlyThisTasksOwnEventsRefreshIt() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Ok(detail("running"))) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertEquals(1, gateway.runCalls)
        bus.emit(ServerEvent("run", """{"type":"run","runId":8,"kind":"state"}"""))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals("another task's event is ignored", 1, gateway.runCalls)
        bus.emit(ServerEvent("run", """{"type":"run","runId":7,"kind":"state"}"""))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(2, gateway.runCalls)
    }

    @Test
    fun anUnknownTaskIsUnreachableWithAPlainMessage() = runTest {
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Failed(FailureKind.Rejected, "That task does not exist.", "RUN_UNKNOWN")) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertEquals(RunDetailUi.Unreachable("That task is not there any more."), vm.ui.value)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeWorkGateway().apply { runScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no")) }
        val vm = vm(gateway, sessions)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
