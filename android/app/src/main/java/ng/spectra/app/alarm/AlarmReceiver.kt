package ng.spectra.app.alarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import ng.spectra.app.MainActivity
import ng.spectra.app.R
import ng.spectra.app.SpectraApp

/**
 * Rings an alarm and handles Snooze and Dismiss. An alarm that is not dismissed rings again two minutes
 * later, up to the limit in [AlarmMath]; telling the owner on the pinned channel is the server's part.
 */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getLongExtra(EXTRA_ID, -1)
        if (id < 0) return
        val store = PrefsAlarmStore(context)
        val scheduler = AlarmScheduler(context)
        when (intent.action) {
            ACTION_RING -> {
                val rings = intent.getIntExtra(EXTRA_RINGS, 1)
                ring(context, store, scheduler, id, rings)
                // Only the first ring starts the server's clock; ringing again must not restart it.
                if (rings <= 1) store.get(id)?.let { tell(context, it, "rang") }
            }
            ACTION_SNOOZE -> {
                context.getSystemService(NotificationManager::class.java).cancel(id.toInt())
                val alarm = store.get(id) ?: return
                val snoozed = AlarmMath.snooze(ringAt = System.currentTimeMillis(), now = System.currentTimeMillis(), minutes = alarm.snoozeMinutes, count = 0)
                scheduler.scheduleAgain(id, snoozed.ringAt, rings = 1)
                tell(context, alarm, "snoozed")
            }
            ACTION_DISMISS -> {
                context.getSystemService(NotificationManager::class.java).cancel(id.toInt())
                scheduler.cancelAgain(id)
                store.get(id)?.let { tell(context, it, "dismissed") }
            }
        }
    }

    /** Tell the server, off the main thread and still alive after onReceive returns; it retries a few times. */
    private fun tell(context: Context, alarm: Alarm, event: String) {
        if (!alarm.escalate) return
        val reporter = (context.applicationContext as SpectraApp).graph.alarmReporter
        val pending = goAsync()
        val at = System.currentTimeMillis()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                reporter.report(alarm, event, at)
            } finally {
                pending.finish()
            }
        }
    }

    private fun ring(context: Context, store: AlarmStore, scheduler: AlarmScheduler, id: Long, rings: Int) {
        val alarm = store.get(id) ?: return
        post(context, alarm)
        // A repeating alarm is set for its next day now; a one-off turns itself off once it has rung.
        if (rings <= 1) {
            if (alarm.repeat == Repeat.Once) store.put(alarm.copy(enabled = false)) else scheduler.schedule(alarm)
        }
        if (AlarmMath.escalation(rings) == EscalationStep.RingAgain) {
            scheduler.scheduleAgain(id, System.currentTimeMillis() + AlarmMath.RING_AGAIN_AFTER_MS, rings + 1)
        }
    }

    private fun post(context: Context, alarm: Alarm) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                enableVibration(true)
                setBypassDnd(true)
            },
        )
        fun action(name: String, code: Int) = PendingIntent.getBroadcast(
            context,
            alarm.id.toInt() * 10 + code,
            Intent(context, AlarmReceiver::class.java).setAction(name).putExtra(EXTRA_ID, alarm.id),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val title = alarm.label.ifBlank { "Alarm" }
        manager.notify(
            alarm.id.toInt(),
            Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(alarm.time)
                .setCategory(Notification.CATEGORY_ALARM)
                .setOngoing(true)
                .setAutoCancel(false)
                .setFullScreenIntent(open, true)
                .setContentIntent(open)
                .addAction(Notification.Action.Builder(null, "Snooze ${alarm.snoozeMinutes} min", action(ACTION_SNOOZE, 2)).build())
                .addAction(Notification.Action.Builder(null, "Dismiss", action(ACTION_DISMISS, 3)).build())
                .build(),
        )
    }

    companion object {
        const val ACTION_RING = "ng.spectra.app.alarm.RING"
        const val ACTION_SNOOZE = "ng.spectra.app.alarm.SNOOZE"
        const val ACTION_DISMISS = "ng.spectra.app.alarm.DISMISS"
        const val EXTRA_ID = "alarm_id"
        const val EXTRA_RINGS = "rings"
        const val CHANNEL = "alarms"
    }
}
