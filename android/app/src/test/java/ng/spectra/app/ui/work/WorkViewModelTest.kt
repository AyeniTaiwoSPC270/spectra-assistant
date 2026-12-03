package ng.spectra.app.ui.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpendDto
import ng.spectra.app.data.TimelineEntryDto
import ng.spectra.app.data.TimelineResponse
import ng.spectra.app.data.WorkRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

@OptIn(ExperimentalCoroutinesApi::class)
class WorkViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val zone = ZoneId.of("Africa/Lagos")
    private val now = LocalDateTime.of(2026, 12, 3, 8, 0).atZone(zone).toInstant().toEpochMilli()
    private val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    private val plan = ApprovalDto("plan", 7, 7, "Plan for: Plan the trip", "A short trip\n\n1. Search")
    private val action = ApprovalDto("action", 4, 9, "Send a message", "post_message to Ada", "send_message")
    private val working = RunCardDto(9, "Research suppliers", "running", stepsDone = 1, stepsTotal = 3, current = "Compare")
    private val waiting = RunCardDto(7, "Plan the trip", "waiting_approval", waitingForPlan = true)
    private val finished = RunCardDto(3, "Old news", "done")

    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    private fun vm(gateway: FakeWorkGateway, sessions: SessionManager = sessions()) = WorkViewModel(
        WorkRepository(gateway, { bus }, pollMs = 60_000, retryMs = 5_000, debounceMs = 300),
        gateway,
        sessions,
        now = { now },
        zone = zone,
    )

    private fun ready(vm: WorkViewModel) = vm.ui.value as WorkUi.Ready

    @Test
    fun theOverviewSeparatesWhatNeedsHimFromWhatIsRunningAndGroupsTheTimeline() = runTest {
        val gateway = FakeWorkGateway().apply {
            runsScript = listOf(ApiResult.Ok(listOf(working, waiting, finished)))
            approvalsScript = listOf(ApiResult.Ok(listOf(plan, action)))
            timelineScript = listOf(
                ApiResult.Ok(
                    TimelineResponse(
                        now,
                        spend = SpendDto(0.012, 2),
                        entries = listOf(TimelineEntryDto(type = "notice", id = "notice:1", ts = now - 6 * 3_600_000L, text = "Good morning")),
                    ),
                ),
            )
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val state = ready(vm)
        assertEquals(listOf("plan", "action"), state.needs.map { it.kind })
        assertEquals(listOf(9L), state.running.map { it.id })
        assertEquals(listOf("While you were away"), state.groups.map { it.title })
        assertEquals("Spent today: $0.012", state.spend)
        assertEquals(false, state.offline)
    }

    @Test
    fun aFailedFirstLoadIsUnreachable() = runTest {
        val gateway = FakeWorkGateway().apply { runsScript = listOf(ApiResult.Failed(FailureKind.Unreachable, "x")) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(vm.ui.value is WorkUi.Unreachable)
    }

    @Test
    fun aFailedRefreshKeepsTheLastNumbersAndSaysItIsOffline() = runTest {
        val gateway = FakeWorkGateway().apply {
            runsScript = listOf(ApiResult.Ok(listOf(working)), ApiResult.Failed(FailureKind.Unreachable, "x"))
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        advanceTimeBy(60_001)
        runCurrent()
        val state = ready(vm)
        assertEquals(listOf(9L), state.running.map { it.id })
        assertTrue(state.offline)
    }

    @Test
    fun approvingAndRejectingAskTheServerAndThenLookAgain() = runTest {
        val gateway = FakeWorkGateway().apply { approvalsScript = listOf(ApiResult.Ok(listOf(action)), ApiResult.Ok(emptyList())) }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.approve(action)
        runCurrent()
        assertEquals(listOf(action to true), gateway.decisions)
        advanceTimeBy(400)
        runCurrent()
        assertTrue("the decided approval is gone after the refresh", ready(vm).needs.isEmpty())
        vm.reject(plan)
        runCurrent()
        assertEquals(plan to false, gateway.decisions.last())
        assertTrue(ready(vm).busy.isEmpty())
    }

    @Test
    fun aRefusedDecisionShowsTheServersWordsAndCanBeDismissed() = runTest {
        val gateway = FakeWorkGateway().apply {
            approvalsScript = listOf(ApiResult.Ok(listOf(action)))
            decideResult = ApiResult.Failed(FailureKind.Rejected, "That goal action was already decided.", "ACTION_DECIDED")
        }
        val vm = vm(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.approve(action)
        runCurrent()
        assertEquals("That goal action was already decided.", ready(vm).error)
        vm.dismissError()
        assertNull(ready(vm).error)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeWorkGateway().apply { runsScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no")) }
        val vm = vm(gateway, sessions)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
