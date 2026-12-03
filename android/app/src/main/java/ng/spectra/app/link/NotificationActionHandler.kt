package ng.spectra.app.link

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.WorkGateway
import ng.spectra.app.ui.LaunchRequest

enum class ActionOutcome { Done, Failed, OpenedApp, NoSession }

/**
 * What a button in a notification does. Go ahead is unambiguous. Approve and Reject act only when
 * exactly one action is waiting on that task: an ambiguous tap must never approve the wrong thing,
 * so it opens the Everything screen instead and does nothing else.
 */
class NotificationActionHandler(
    private val sessions: SessionManager,
    private val gateway: WorkGateway,
    private val cancel: (notificationId: Int) -> Unit,
    private val open: (request: LaunchRequest, notificationId: Int) -> Unit,
) {
    suspend fun goAhead(runId: Long, notificationId: Int): ActionOutcome {
        val session = sessions.session.value ?: return ActionOutcome.NoSession
        return finish(gateway.goAhead(session, runId), notificationId)
    }

    suspend fun decide(runId: Long, approve: Boolean, notificationId: Int): ActionOutcome {
        val session = sessions.session.value ?: return ActionOutcome.NoSession
        val waiting = when (val result = gateway.approvals(session)) {
            is ApiResult.Ok -> result.value.filter { it.kind == "action" && it.runId == runId }
            is ApiResult.Failed -> return finish(result, notificationId)
        }
        if (waiting.size != 1) {
            open(LaunchRequest.Work, notificationId)
            return ActionOutcome.OpenedApp
        }
        return finish(gateway.decide(session, waiting.single(), approve), notificationId)
    }

    private fun finish(result: ApiResult<Unit>, notificationId: Int): ActionOutcome = when (result) {
        is ApiResult.Ok -> {
            cancel(notificationId)
            ActionOutcome.Done
        }
        is ApiResult.Failed -> {
            if (result.kind == FailureKind.Unauthorized) sessions.clear()
            ActionOutcome.Failed
        }
    }
}
