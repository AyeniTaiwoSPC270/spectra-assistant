package ng.spectra.app.ui.code

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.CodeApprovalDto
import ng.spectra.app.data.CodeSessionDetail
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeCodeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.RepoDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.theme.LightColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CodeViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun detail(status: String = "active", mode: String = "manual", approvals: List<CodeApprovalDto> = emptyList(), verify: String = "none") =
        CodeSessionDetail(id = 7, repo = "demo", mode = mode, status = status, verifyState = verify, approvals = approvals)

    private fun list(gateway: FakeCodeGateway) = CodeListViewModel(gateway, sessions())
    private fun one(gateway: FakeCodeGateway) = CodeSessionViewModel(7, gateway, sessions())
    private fun ready(vm: CodeListViewModel) = vm.ui.value as CodeListUi.Ready
    private fun ready(vm: CodeSessionViewModel) = vm.ui.value as CodeSessionUi.Ready

    @Test
    fun theListShowsReposAndSessionsAndAFailureShowsTheMessage() = runTest {
        val gateway = FakeCodeGateway(ApiResult.Ok(listOf(RepoDto("demo", branch = "main"))))
        val vm = list(gateway)
        vm.load()
        assertEquals(listOf("demo"), ready(vm).repos.map { it.name })
        val down = CodeListViewModel(FakeCodeGateway(ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")), sessions())
        down.load()
        assertEquals(CodeListUi.Unreachable("I can't reach the server."), down.ui.value)
    }

    @Test
    fun aServerWithCodingOffIsSaidSoInsteadOfBeingAnError() = runTest {
        val gateway = FakeCodeGateway(ApiResult.Failed(FailureKind.Rejected, "Coding is not running on this server.", CODE_OFF))
        val vm = list(gateway)
        vm.load()
        assertTrue(ready(vm).off)
    }

    @Test
    fun aNewSessionNeedsAGoalThenStartsAndHandsBackItsIdOnce() = runTest {
        val gateway = FakeCodeGateway(ApiResult.Ok(listOf(RepoDto("demo"))))
        val vm = list(gateway)
        vm.load()
        vm.openSheet("demo")
        vm.start()
        assertTrue("an empty goal starts nothing", gateway.started.isEmpty())
        vm.onGoal("  fix the failing test ")
        vm.setMode("plan")
        vm.start()
        assertEquals(listOf(Triple("demo", "fix the failing test", "plan")), gateway.started)
        assertEquals(7L, ready(vm).started)
        assertNull(ready(vm).sheet)
        vm.consumeStarted()
        assertNull(ready(vm).started)
    }

    @Test
    fun aRefusedStartKeepsTheSheetAndSaysWhy() = runTest {
        val gateway = FakeCodeGateway(ApiResult.Ok(listOf(RepoDto("demo")))).apply {
            startResult = ApiResult.Failed(FailureKind.Rejected, "No model is set for coding.", "NO_CODE_ROUTE")
        }
        val vm = list(gateway)
        vm.load()
        vm.openSheet("demo")
        vm.onGoal("x")
        vm.start()
        assertEquals("No model is set for coding.", ready(vm).error)
        assertEquals("demo", ready(vm).sheet?.repo)
    }

    @Test
    fun watchingReadsAtOnceThenEveryFewSecondsAndStopsWhenTheSessionEnds() = runTest {
        val gateway = FakeCodeGateway()
        val vm = one(gateway)
        vm.load()
        vm.startWatching()
        runCurrent()
        val first = gateway.detailCalls
        advanceTimeBy(CODE_POLL_MS + 1)
        runCurrent()
        assertEquals(first + 1, gateway.detailCalls)
        gateway.detailResult = ApiResult.Ok(detail(status = "done", verify = "unverified"))
        advanceTimeBy(CODE_POLL_MS + 1)
        runCurrent()
        val ended = gateway.detailCalls
        advanceTimeBy(CODE_POLL_MS * 5)
        runCurrent()
        assertEquals("a finished session is not read again", ended, gateway.detailCalls)
        assertEquals("unverified", ready(vm).detail.verifyState)
        vm.stopWatching()
    }

    @Test
    fun anApprovalIsAnsweredThroughTheGatewayAndTheSessionIsReadAgain() = runTest {
        val approval = CodeApprovalDto(id = 4, tool = "edit_file", label = "edit a.js")
        val gateway = FakeCodeGateway().apply { detailResult = ApiResult.Ok(detail(approvals = listOf(approval))) }
        val vm = one(gateway)
        vm.load()
        assertEquals(4L, ready(vm).detail.approvals.single().id)
        val before = gateway.detailCalls
        vm.decide(4, false)
        assertEquals(listOf(4L to false), gateway.decisions)
        assertTrue(gateway.detailCalls > before)
    }

    @Test
    fun theModeCyclesThroughTheOnesAPhoneOffersAndNeverToBypass() = runTest {
        val gateway = FakeCodeGateway().apply { detailResult = ApiResult.Ok(detail(mode = "auto")) }
        val vm = one(gateway)
        vm.load()
        vm.cycleMode()
        assertEquals(listOf(7L to "manual"), gateway.modes)
        assertFalse(CodeModes.contains("bypassPermissions"))
    }

    @Test
    fun aRefusedModeChangeIsShownNotSwallowed() = runTest {
        val gateway = FakeCodeGateway().apply { writeResult = ApiResult.Failed(FailureKind.Rejected, "A turn is running; change the mode when it stops.", "TURN_RUNNING") }
        val vm = one(gateway)
        vm.load()
        vm.cycleMode()
        assertEquals("A turn is running; change the mode when it stops.", ready(vm).error)
    }

    @Test
    fun unverifiedIsNeverToldAsSuccess() {
        val colors = LightColors
        assertEquals("Done, unverified", CodeStyle.label("done", "unverified"))
        assertEquals("Done, checked", CodeStyle.label("done", "verified"))
        assertEquals(colors.needs, CodeStyle.tone("done", "unverified", colors))
        assertFalse(CodeStyle.tone("done", "unverified", colors) == colors.done)
        assertEquals(ng.spectra.app.ui.characters.CharState.Needs, CodeStyle.charState("done", "unverified"))
    }
}
