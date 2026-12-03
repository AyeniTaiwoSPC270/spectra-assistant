package ng.spectra.app.link

import kotlinx.coroutines.runBlocking
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.LaunchRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationActionHandlerTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val cancelled = mutableListOf<Int>()
    private val opened = mutableListOf<LaunchRequest>()

    private fun action(id: Long, runId: Long?) = ApprovalDto("action", id, runId, "Send a message", "post_message to Ada", "send_message")
    private fun handler(gateway: FakeWorkGateway, sessions: SessionManager = SessionManager(InMemoryTokenStore().also { it.save(session) })) =
        NotificationActionHandler(sessions, gateway, { cancelled += it }, { request, _ -> opened += request })

    @Test
    fun goAheadStartsThePlanAndClearsTheNotification() = runBlocking {
        val gateway = FakeWorkGateway()
        assertEquals(ActionOutcome.Done, handler(gateway).goAhead(12, 77))
        assertEquals(listOf(12L), gateway.goAheads)
        assertEquals(listOf(77), cancelled)
    }

    @Test
    fun approveActsWhenExactlyOneActionIsWaitingForThatTask() = runBlocking {
        val gateway = FakeWorkGateway().apply { approvalsScript = listOf(ApiResult.Ok(listOf(action(4, 12), action(5, 99)))) }
        assertEquals(ActionOutcome.Done, handler(gateway).decide(12, approve = true, notificationId = 78))
        assertEquals(listOf(action(4, 12) to true), gateway.decisions)
        assertEquals(listOf(78), cancelled)
    }

    @Test
    fun rejectUsesTheSameRule() = runBlocking {
        val gateway = FakeWorkGateway().apply { approvalsScript = listOf(ApiResult.Ok(listOf(action(4, 12)))) }
        handler(gateway).decide(12, approve = false, notificationId = 1)
        assertEquals(listOf(action(4, 12) to false), gateway.decisions)
    }

    @Test
    fun twoActionsForTheTaskMeansNothingIsDecidedAndTheAppOpens() = runBlocking {
        val gateway = FakeWorkGateway().apply { approvalsScript = listOf(ApiResult.Ok(listOf(action(4, 12), action(5, 12)))) }
        assertEquals(ActionOutcome.OpenedApp, handler(gateway).decide(12, approve = true, notificationId = 78))
        assertTrue(gateway.decisions.isEmpty())
        assertTrue(cancelled.isEmpty())
        assertEquals(listOf<LaunchRequest>(LaunchRequest.Work), opened)
    }

    @Test
    fun noActionWaitingMeansTheAppOpensToo() = runBlocking {
        val gateway = FakeWorkGateway().apply { approvalsScript = listOf(ApiResult.Ok(listOf(action(5, 99)))) }
        assertEquals(ActionOutcome.OpenedApp, handler(gateway).decide(12, approve = true, notificationId = 1))
        assertTrue(gateway.decisions.isEmpty())
    }

    @Test
    fun aFailureKeepsTheNotificationSoItCanBeTriedAgain() = runBlocking {
        val gateway = FakeWorkGateway().apply { controlResult = ApiResult.Failed(FailureKind.Unreachable, "x") }
        assertEquals(ActionOutcome.Failed, handler(gateway).goAhead(12, 77))
        assertTrue(cancelled.isEmpty())
    }

    @Test
    fun noSessionDoesNothing() = runBlocking {
        val gateway = FakeWorkGateway()
        val sessions = SessionManager(InMemoryTokenStore())
        assertEquals(ActionOutcome.NoSession, handler(gateway, sessions).goAhead(12, 1))
        assertEquals(ActionOutcome.NoSession, handler(gateway, sessions).decide(12, true, 1))
        assertTrue(gateway.goAheads.isEmpty())
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runBlocking {
        val store = InMemoryTokenStore().also { it.save(session) }
        val sessions = SessionManager(store)
        val gateway = FakeWorkGateway().apply { controlResult = ApiResult.Failed(FailureKind.Unauthorized, "no") }
        handler(gateway, sessions).goAhead(12, 1)
        assertNull(sessions.session.value)
    }
}
