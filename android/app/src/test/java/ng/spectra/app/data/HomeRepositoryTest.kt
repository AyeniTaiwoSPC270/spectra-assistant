package ng.spectra.app.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeRepositoryTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private fun home(needs: Int = 0) = HomeResponse(
        generatedAt = 1L,
        spectra = SpectraSummary(if (needs > 0) "needs" else "idle"),
        today = TodaySummary(needs, 0, 0),
        channels = listOf(ChannelDto("general", "#general", null, "Hello", null, "idle")),
    )

    private fun ok(needs: Int = 0) = ApiResult.Ok(home(needs))
    private fun failed(kind: FailureKind) = ApiResult.Failed(kind, "x")
    private fun repo(gateway: FakeGateway) = HomeRepository(gateway, pollMs = 60_000, retryMs = 5_000, debounceMs = 300)

    @Test
    fun loadsAtOnceAndAgainOnTheTimer() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        assertEquals(HomeLoad.Loading, seen[0])
        assertEquals(1, (seen[1] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(0, (seen[2] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(60_000L, currentTime)
    }

    @Test
    fun anEventRefreshesLongBeforeTheTimer() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        runCurrent()
        gateway.bus.emit(ServerEvent("notice", """{"type":"notice"}"""))
        advanceUntilIdle()
        job.join()
        assertEquals(0, (seen[2] as HomeLoad.Ready).home.today.needsYou)
        assertTrue("took $currentTime ms", currentTime < 1_000)
    }

    @Test
    fun theReadyEventDoesNotTriggerAnotherLoad() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok()))
        val job = launch { repo(gateway).observe(session).take(2).toList() }
        runCurrent()
        gateway.bus.emit(ServerEvent("ready", """{"type":"ready"}"""))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(1, gateway.homeCalls)
        advanceUntilIdle()
        job.join()
    }

    @Test
    fun aFailedRefreshKeepsWhatWasShownAndRetriesSoon() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), failed(FailureKind.Unreachable), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(4).toList(seen) }
        advanceUntilIdle()
        job.join()
        val failure = seen[2] as HomeLoad.Failed
        assertEquals(FailureKind.Unreachable, failure.kind)
        assertEquals(1, failure.last?.today?.needsYou)
        assertEquals(0, (seen[3] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(65_000L, currentTime)
    }

    @Test
    fun beingOfflineFromTheStartRetriesAfterFiveSeconds() = runTest {
        val gateway = FakeGateway(homeScript = listOf(failed(FailureKind.Unreachable), ok()))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        assertEquals(null, (seen[1] as HomeLoad.Failed).last)
        assertTrue(seen[2] is HomeLoad.Ready)
        assertEquals(5_000L, currentTime)
    }

    @Test
    fun aRevokedTokenEndsTheFlowWithSignedOut() = runTest {
        val gateway = FakeGateway(homeScript = listOf(failed(FailureKind.Unauthorized)))
        val seen = repo(gateway).observe(session).toList()
        assertEquals(listOf(HomeLoad.Loading, HomeLoad.SignedOut), seen)
        assertEquals(1, gateway.homeCalls)
    }

    @Test
    fun anEventStreamRefusedAsUnauthorizedChecksAtOnce() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(), failed(FailureKind.Unauthorized)))
        gateway.eventsFailure = UnauthorizedException()
        val seen = repo(gateway).observe(session).toList()
        assertEquals(HomeLoad.SignedOut, seen.last())
        assertTrue("took $currentTime ms", currentTime < 60_000)
    }
}
