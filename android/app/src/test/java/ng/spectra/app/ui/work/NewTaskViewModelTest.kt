package ng.spectra.app.ui.work

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.StartRunResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class NewTaskViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    @Test
    fun theSwitchStartsAsTheOwnersSettingAndChangingItIsForThisTaskOnly() = runTest {
        val prefs = InMemoryPreferences().apply { plansFirst = false }
        val vm = NewTaskViewModel(FakeWorkGateway(), sessions(), prefs)
        vm.open()
        assertTrue(vm.state.value.open)
        assertFalse(vm.state.value.plansFirst)
        vm.setPlansFirst(true)
        assertTrue(vm.state.value.plansFirst)
        assertFalse("the setting itself is untouched", prefs.plansFirst)
    }

    @Test
    fun aTooShortGoalIsCaughtBeforeTheNetwork() = runTest {
        val gateway = FakeWorkGateway()
        val vm = NewTaskViewModel(gateway, sessions(), InMemoryPreferences())
        vm.open()
        vm.onGoal("hi")
        vm.start()
        assertTrue(gateway.started.isEmpty())
        assertEquals("Tell me a little more about what to get done.", vm.state.value.error)
        assertTrue(vm.state.value.open)
    }

    @Test
    fun startingSendsTheGoalAndTheSwitchThenHandsBackTheNewTask() = runTest {
        val gateway = FakeWorkGateway().apply { startResult = ApiResult.Ok(StartRunResponse(12)) }
        val vm = NewTaskViewModel(gateway, sessions(), InMemoryPreferences())
        vm.open()
        vm.onGoal("  Sort the invoices  ")
        vm.start()
        assertEquals(listOf("Sort the invoices" to true), gateway.started)
        val state = vm.state.value
        assertFalse(state.open)
        assertFalse(state.busy)
        assertEquals(12L, state.started)
        vm.consumeStarted()
        assertNull(vm.state.value.started)
    }

    @Test
    fun turningThePlanFirstSwitchOffStartsTheTaskStraightAway() = runTest {
        val gateway = FakeWorkGateway()
        val vm = NewTaskViewModel(gateway, sessions(), InMemoryPreferences())
        vm.open()
        vm.onGoal("Sort the invoices")
        vm.setPlansFirst(false)
        vm.start()
        assertEquals(listOf("Sort the invoices" to false), gateway.started)
    }

    @Test
    fun theServersRefusalIsShownAndTheCardStaysOpen() = runTest {
        val gateway = FakeWorkGateway().apply {
            startResult = ApiResult.Failed(FailureKind.Rejected, "Long-running work is switched off.", "AUTONOMY_OFF")
        }
        val vm = NewTaskViewModel(gateway, sessions(), InMemoryPreferences())
        vm.open()
        vm.onGoal("Sort the invoices")
        vm.start()
        assertEquals("Long-running work is switched off.", vm.state.value.error)
        assertTrue(vm.state.value.open)
        assertFalse(vm.state.value.busy)
        vm.onGoal("Sort the invoices please")
        assertNull("editing clears the message", vm.state.value.error)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeWorkGateway().apply { startResult = ApiResult.Failed(FailureKind.Unauthorized, "no") }
        val vm = NewTaskViewModel(gateway, sessions, InMemoryPreferences())
        vm.open()
        vm.onGoal("Sort the invoices")
        vm.start()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
