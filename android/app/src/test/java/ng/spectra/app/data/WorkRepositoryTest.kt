package ng.spectra.app.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class WorkRepositoryTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    private fun card(id: Long) = RunCardDto(id, "Task $id", "running")
    private fun approval(id: Long) = ApprovalDto("action", id, 1, "Send a message", "To Ada: hi", "send_message")
    private fun runs(vararg ids: Long) = ApiResult.Ok(ids.map(::card))
    private fun repo(gateway: FakeWorkGateway, events: (Session) -> Flow<ServerEvent> = { bus }) =
        WorkRepository(gateway, events, pollMs = 60_000, retryMs = 5_000, debounceMs = 300)

    @Test
    fun readsAllThreeTogetherAtOnceAndAgainOnTheTimer() = runTest {
        val gateway = FakeWorkGateway().apply {
            runsScript = listOf(runs(1), runs(1, 2))
            approvalsScript = listOf(ApiResult.Ok(listOf(approval(5))), ApiResult.Ok(emptyList()))
        }
        val seen = mutableListOf<Load<WorkSnapshot>>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        assertEquals(Load.Loading, seen[0])
        val first = (seen[1] as Load.Ready).value
        assertEquals(listOf(1L), first.runs.map { it.id })
        assertEquals(listOf(5L), first.approvals.map { it.id })
        val second = (seen[2] as Load.Ready).value
        assertEquals(listOf(1L, 2L), second.runs.map { it.id })
        assertTrue(second.approvals.isEmpty())
        assertEquals(60_000L, currentTime)
    }

    @Test
    fun aRunOrNoticeEventRefreshesLongBeforeTheTimer() = runTest {
        for (type in listOf("run", "notice", "run_action", "pending_action", "channel_message")) {
            val gateway = FakeWorkGateway().apply { runsScript = listOf(runs(1), runs(1, 2)) }
            val seen = mutableListOf<Load<WorkSnapshot>>()
            val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
            runCurrent()
            bus.emit(ServerEvent(type, """{"type":"$type"}"""))
            advanceUntilIdle()
            job.join()
            assertEquals("after a $type event", 2, (seen[2] as Load.Ready).value.runs.size)
        }
    }

    @Test
    fun readyAndUnrelatedEventsDoNotTriggerAnotherLoad() = runTest {
        val gateway = FakeWorkGateway()
        val job = launch { repo(gateway).observe(session).take(2).toList() }
        runCurrent()
        bus.emit(ServerEvent("ready", """{"type":"ready"}"""))
        bus.emit(ServerEvent("status", """{"type":"status"}"""))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(1, gateway.runsCalls)
        advanceUntilIdle()
        job.join()
    }

    @Test
    fun oneFailedReadFailsTheWholeSnapshotAndNothingHalfDrawnIsShown() = runTest {
        val gateway = FakeWorkGateway().apply {
            approvalsScript = listOf(ApiResult.Failed(FailureKind.Server, "boom"), ApiResult.Ok(emptyList()))
        }
        val seen = mutableListOf<Load<WorkSnapshot>>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        val failure = seen[1] as Load.Failed
        assertEquals(FailureKind.Server, failure.kind)
        assertNull("nothing was ever shown before", failure.last)
        assertTrue(seen[2] is Load.Ready)
        assertEquals(5_000L, currentTime)
        assertEquals("the timeline is not read when an earlier read failed", 1, gateway.timelineCalls)
    }

    @Test
    fun aFailedRefreshKeepsWhatWasShown() = runTest {
        val gateway = FakeWorkGateway().apply {
            runsScript = listOf(runs(1), ApiResult.Failed(FailureKind.Unreachable, "x"))
        }
        val seen = mutableListOf<Load<WorkSnapshot>>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        val failure = seen[2] as Load.Failed
        assertEquals(listOf(1L), failure.last?.runs?.map { it.id })
    }

    @Test
    fun aRevokedTokenEndsTheFlowWithSignedOut() = runTest {
        val gateway = FakeWorkGateway().apply { runsScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no")) }
        assertEquals(listOf(Load.Loading, Load.SignedOut), repo(gateway).observe(session).toList())
    }

    @Test
    fun anEventStreamRefusedAsUnauthorizedChecksAtOnce() = runTest {
        val gateway = FakeWorkGateway().apply {
            runsScript = listOf(runs(1), ApiResult.Failed(FailureKind.Unauthorized, "no"))
        }
        val seen = repo(gateway) { flow { throw UnauthorizedException() } }.observe(session).toList()
        assertEquals(Load.SignedOut, seen.last())
        assertTrue("took $currentTime ms", currentTime < 60_000)
    }
}
