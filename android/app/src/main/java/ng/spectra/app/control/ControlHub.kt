package ng.spectra.app.control

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import ng.spectra.app.R

/**
 * Where a control session lives. Off until the owner starts it, a notification shows for as long as it is
 * on, and one tap on it stops it. The service does the touching; this decides whether anything may happen.
 */
object ControlHub {
    val session = ControlSession()

    @Volatile
    var service: SpectraControlService? = null

    private const val CHANNEL = "control"
    private const val NOTICE_ID = 7001

    fun start(context: Context) {
        session.start()
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Phone control", NotificationManager.IMPORTANCE_LOW))
        val stop = PendingIntent.getBroadcast(
            context,
            NOTICE_ID,
            Intent(context, ControlStopReceiver::class.java).setAction(ControlStopReceiver.ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        manager.notify(
            NOTICE_ID,
            Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("Spectra is using your phone")
                .setContentText("Tap Stop to end it at any time.")
                .setOngoing(true)
                .addAction(Notification.Action.Builder(null, "Stop", stop).build())
                .build(),
        )
    }

    fun stop(context: Context) {
        session.stop()
        context.getSystemService(NotificationManager::class.java).cancel(NOTICE_ID)
    }
}

class ControlStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION) ControlHub.stop(context)
    }

    companion object {
        const val ACTION = "ng.spectra.app.control.STOP"
    }
}
