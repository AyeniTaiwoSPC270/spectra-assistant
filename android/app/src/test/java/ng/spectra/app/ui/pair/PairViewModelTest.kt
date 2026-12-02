package ng.spectra.app.ui.pair

import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.PairResponse
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PairViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val token = "spd_" + "c".repeat(64)
    private val store = InMemoryTokenStore()
    private val sessions = SessionManager(store)

    private fun viewModel(gateway: FakeGateway) = PairViewModel(gateway, sessions, deviceName = "Pixel 8")

    @Test
    fun aGoodAddressAndCodePairAndKeepTheSession() {
        val gateway = FakeGateway(pairResult = ApiResult.Ok(PairResponse(true, token, 1, "Pixel 8")))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("k7qf 93mz")
        vm.submit()
        assertEquals(listOf(Triple("http://100.98.84.88", "K7QF-93MZ", "Pixel 8")), gateway.pairCalls)
        val expected = Session("http://100.98.84.88", token, "Pixel 8")
        assertEquals(expected, sessions.session.value)
        assertEquals(expected, store.load())
        assertFalse(vm.state.value.busy)
        assertNull(vm.state.value.error)
    }

    @Test
    fun aBadAddressNeverReachesTheNetwork() {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        vm.onAddress("http://example.com")
        vm.onCode("K7QF-93MZ")
        vm.submit()
        assertTrue(gateway.pairCalls.isEmpty())
        assertTrue(vm.state.value.error!!.contains("https://"))
        assertNull(sessions.session.value)
    }

    @Test
    fun aShortCodeIsCaughtBeforeTheNetwork() {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("K7QF")
        vm.submit()
        assertTrue(gateway.pairCalls.isEmpty())
        assertTrue(vm.state.value.error!!.contains("eight"))
    }

    @Test
    fun aRejectedCodeShowsTheServersWords() {
        val gateway = FakeGateway(pairResult = ApiResult.Failed(FailureKind.Rejected, "That code is wrong or has expired. Type /pair for a new one.", "BAD_CODE"))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("AAAA-BBBB")
        vm.submit()
        assertEquals("That code is wrong or has expired. Type /pair for a new one.", vm.state.value.error)
        assertFalse(vm.state.value.busy)
        assertNull(sessions.session.value)
    }

    @Test
    fun anUnreachableServerSaysSoAndMentionsTailscale() {
        val gateway = FakeGateway(pairResult = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server."))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("AAAA-BBBB")
        vm.submit()
        assertTrue(vm.state.value.error!!.contains("Tailscale"))
    }

    @Test
    fun editingEitherFieldClearsTheError() {
        val vm = viewModel(FakeGateway())
        vm.submit()
        assertNotNull(vm.state.value.error)
        vm.onAddress("100")
        assertNull(vm.state.value.error)
    }

    @Test
    fun theTokenNeverAppearsInTheState() {
        val vm = viewModel(FakeGateway(pairResult = ApiResult.Ok(PairResponse(true, token, 1, "Pixel 8"))))
        vm.onAddress("100.98.84.88")
        vm.onCode("K7QF-93MZ")
        vm.submit()
        assertFalse(vm.state.value.toString().contains("spd_"))
    }
}
