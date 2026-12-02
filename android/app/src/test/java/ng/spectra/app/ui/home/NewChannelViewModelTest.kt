package ng.spectra.app.ui.home

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.AgentDto
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class NewChannelViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    @Test
    fun openingLoadsTheTeammatesAndStartsEmpty() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Ok(listOf(AgentDto("scout", "x"), AgentDto("tick", "y")))
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        assertTrue(vm.state.value.open)
        assertEquals(listOf("scout", "tick"), vm.state.value.teammates)
        assertEquals("", vm.state.value.name)
        assertNull(vm.state.value.chosen)
    }

    @Test
    fun theTeammatesFailingToLoadStillLetsHimMakeAChannelWithNone() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        assertTrue(vm.state.value.open)
        assertTrue(vm.state.value.teammates.isEmpty())
    }

    @Test
    fun aNameIsCleanedAndSentWithTheChosenTeammateThenTheDialogCloses() = runTest {
        val gateway = FakeGateway()
        gateway.teammatesResult = ApiResult.Ok(listOf(AgentDto("scout", "x")))
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("  #Jobs ")
        vm.choose("scout")
        vm.create()
        assertEquals(listOf("jobs" to "scout"), gateway.created)
        assertFalse(vm.state.value.open)
        assertFalse(vm.state.value.busy)
    }

    @Test
    fun noTeammateChosenSendsNone() = runTest {
        val gateway = FakeGateway()
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("errands")
        vm.create()
        assertEquals(listOf("errands" to null), gateway.created)
    }

    @Test
    fun aShortNameIsCaughtBeforeTheNetwork() = runTest {
        val gateway = FakeGateway()
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("a")
        vm.create()
        assertTrue(gateway.created.isEmpty())
        assertTrue(vm.state.value.error!!.contains("two letters"))
        assertTrue(vm.state.value.open)
    }

    @Test
    fun theServersReasonIsShownAndTheDialogStaysOpen() = runTest {
        val gateway = FakeGateway()
        gateway.createResult = ApiResult.Failed(FailureKind.Rejected, "#jobs already exists.", "NAME_TAKEN")
        val vm = NewChannelViewModel(gateway, sessions())
        vm.open()
        vm.onName("jobs")
        vm.create()
        assertEquals("#jobs already exists.", vm.state.value.error)
        assertTrue(vm.state.value.open)
        assertFalse(vm.state.value.busy)
        vm.onName("jobs2")
        assertNull("editing clears the message", vm.state.value.error)
    }

    @Test
    fun dismissingClosesIt() = runTest {
        val vm = NewChannelViewModel(FakeGateway(), sessions())
        vm.open()
        vm.dismiss()
        assertFalse(vm.state.value.open)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeGateway()
        gateway.createResult = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val vm = NewChannelViewModel(gateway, sessions)
        vm.open()
        vm.onName("jobs")
        vm.create()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
