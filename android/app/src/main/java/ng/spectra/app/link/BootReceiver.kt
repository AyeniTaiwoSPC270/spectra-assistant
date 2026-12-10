package ng.spectra.app.link

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import ng.spectra.app.SpectraApp

/**
 * After a restart the connection comes back by itself, if it was on and the phone is still paired,
 * and every alarm is set again, because the system forgets them all when it restarts.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val graph = (context.applicationContext as SpectraApp).graph
        graph.alarmScheduler.rescheduleAll(graph.alarmStore)
        graph.link.ensureRunning()
    }
}
