package ng.spectra.app.link

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import ng.spectra.app.SpectraApp

/** The buttons in a notification. The work is in [NotificationActionHandler]; this only carries it to a background thread. */
class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val runId = intent.getLongExtra(EXTRA_RUN, 0L)
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION, 0)
        val action = intent.action ?: return
        if (runId <= 0L) return
        val graph = (context.applicationContext as SpectraApp).graph
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (action) {
                    GO_AHEAD -> graph.notificationActions.goAhead(runId, notificationId)
                    APPROVE -> graph.notificationActions.decide(runId, approve = true, notificationId = notificationId)
                    REJECT -> graph.notificationActions.decide(runId, approve = false, notificationId = notificationId)
                }
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val GO_AHEAD = "ng.spectra.app.GO_AHEAD"
        const val APPROVE = "ng.spectra.app.APPROVE"
        const val REJECT = "ng.spectra.app.REJECT"
        const val EXTRA_RUN = "runId"
        const val EXTRA_NOTIFICATION = "notificationId"
    }
}
