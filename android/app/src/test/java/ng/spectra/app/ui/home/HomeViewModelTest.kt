package ng.spectra.app.ui.home

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.CharState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val home = HomeResponse(
        1L, SpectraSummary("needs"), TodaySummary(1, 0, 0),
        listOf(ChannelDto("general", "#general", null, "Hello", null, "needs")),
    )

    private fun pairedSessions(store: InMemoryTokenStore = InMemoryTokenStore()) =
        SessionManager(store.also { it.save(session) })

    @Test
    fun showsHomeOnceThereIsASession() = runTest {
        val vm = HomeViewModel(HomeRepository(FakeGateway(homeScript = listOf(ApiResult.Ok(home)))), pairedSessions()) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val ui = vm.ui.value as HomeUi.Ready
        assertEquals("Morning. You slept, I worked. Just one thing needs you.", ui.greeting)
        assertEquals(CharState.Needs, ui.spectra)
    }

    @Test
    fun aRevokedTokenForgetsTheSessionSoPairingComesBack() = runTest {
        val store = InMemoryTokenStore()
        val sessions = pairedSessions(store)
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no")))
        val vm = HomeViewModel(HomeRepository(gateway), sessions) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }

    @Test
    fun retryLoadsAgainAfterAFailure() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unreachable, "x"), ApiResult.Ok(home)))
        val vm = HomeViewModel(HomeRepository(gateway), pairedSessions()) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(vm.ui.value is HomeUi.Unreachable)
        vm.retry()
        runCurrent()
        assertTrue(vm.ui.value is HomeUi.Ready)
    }
}
