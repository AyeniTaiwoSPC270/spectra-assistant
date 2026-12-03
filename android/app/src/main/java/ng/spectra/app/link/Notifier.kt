package ng.spectra.app.link

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import ng.spectra.app.R
import ng.spectra.app.ui.LaunchRequest

/**
 * Posts what [NotificationPlanner] decided. Nothing from a notice ever shows on a locked screen: the
 * notification is private and carries a public version that says only that she has something. The
 * buttons that change anything (Go ahead, Approve, Reject) need the phone unlocked.
 */
class Notifier(private val context: Context) : NoticeSink {
    private val manager: NotificationManager get() = context.getSystemService(NotificationManager::class.java)

    fun ensureChannels() {
        manager.createNotificationChannel(
            NotificationChannel(NotifyChannel.Needs.id, NotifyChannel.Needs.label, NotificationManager.IMPORTANCE_HIGH).apply { enableVibration(true) },
        )
        manager.createNotificationChannel(NotificationChannel(NotifyChannel.Briefings.id, NotifyChannel.Briefings.label, NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(NotifyChannel.Updates.id, NotifyChannel.Updates.label, NotificationManager.IMPORTANCE_LOW))
        manager.createNotificationChannel(NotificationChannel(LINK_CHANNEL, "Listening for updates", NotificationManager.IMPORTANCE_MIN))
    }

    override fun show(plan: NotifyPlan) {
        ensureChannels()
        manager.notify(plan.noticeId.toInt(), build(plan))
    }

    fun cancel(notificationId: Int) = manager.cancel(notificationId)

    /** A screen she wants in front of him (an alarm, a text) that Android will not let a background service open: tapping this opens it. */
    fun offer(title: String, text: String, intent: Intent) {
        ensureChannels()
        val id = OFFER_BASE + (offers++ % 100)
        manager.notify(
            id,
            Notification.Builder(context, NotifyChannel.Needs.id)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion(NotifyChannel.Needs))
                .build(),
        )
    }

    /** An approve or reject that was ambiguous replaces the notification with a plain pointer, rather than guessing. */
    fun showNeedsChoice(notificationId: Int) {
        ensureChannels()
        val open = openIntent(notificationId * 10, LaunchRequest.Work)
        manager.notify(
            notificationId,
            Notification.Builder(context, NotifyChannel.Needs.id)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("Needs a closer look")
                .setContentText("More than one thing is waiting on that task. Tap to choose.")
                .setContentIntent(open)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion(NotifyChannel.Needs))
                .build(),
        )
    }

    /** The always-on notification of the foreground connection. It says what is running and can be switched off from here. */
    fun listening(stop: PendingIntent): Notification {
        ensureChannels()
        return Notification.Builder(context, LINK_CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Spectra is listening for updates")
            .setContentText("So she can message you first. Tap Stop to switch it off.")
            .setContentIntent(openIntent(0, LaunchRequest.Work))
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_notification), "Stop listening", stop).build())
            .build()
    }

    private fun build(plan: NotifyPlan): Notification {
        val id = plan.noticeId.toInt()
        val open = openIntent(id * 10, plan.runId?.let { LaunchRequest.Run(it) } ?: LaunchRequest.Work)
        val builder = Notification.Builder(context, plan.channel.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(plan.title)
            .setContentText(plan.text)
            .setStyle(Notification.BigTextStyle().bigText(plan.text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion(plan.channel))
        plan.actions.forEachIndexed { index, action -> builder.addAction(button(plan, action, index, open)) }
        return builder.build()
    }

    private fun publicVersion(channel: NotifyChannel): Notification =
        Notification.Builder(context, channel.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Spectra")
            .setContentText("Spectra has something for you")
            .build()

    private fun button(plan: NotifyPlan, action: NotifyAction, index: Int, open: PendingIntent): Notification.Action {
        val icon = Icon.createWithResource(context, R.drawable.ic_notification)
        val (label, kind) = when (action) {
            NotifyAction.GoAhead -> "Go ahead" to NotificationActionReceiver.GO_AHEAD
            NotifyAction.Approve -> "Approve" to NotificationActionReceiver.APPROVE
            NotifyAction.Reject -> "Reject" to NotificationActionReceiver.REJECT
            NotifyAction.Open -> "Open" to null
        }
        if (kind == null) return Notification.Action.Builder(icon, label, open).build()
        val intent = Intent(context, NotificationActionReceiver::class.java)
            .setAction(kind)
            .putExtra(NotificationActionReceiver.EXTRA_RUN, plan.runId ?: 0L)
            .putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION, plan.noticeId.toInt())
        val pending = PendingIntent.getBroadcast(context, plan.noticeId.toInt() * 10 + index + 1, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Action.Builder(icon, label, pending)
            .also { if (Build.VERSION.SDK_INT >= 31) it.setAuthenticationRequired(true) }
            .build()
    }

    private fun openIntent(requestCode: Int, request: LaunchRequest): PendingIntent =
        PendingIntent.getActivity(context, requestCode, LaunchRequest.intentFor(context, request), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private var offers = 0

    companion object {
        const val LINK_CHANNEL = "link"
        const val LINK_NOTIFICATION_ID = 1
        private const val OFFER_BASE = 900_000
    }
}
