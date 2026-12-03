package ng.spectra.app.phone

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import ng.spectra.app.SpectraApp

/**
 * Feeds the in-memory list of recent notifications, and only exists once the owner has given the app
 * notification access in the phone's settings. It stores nothing and decides nothing: the skip rules
 * and the power switch live elsewhere.
 */
class SpectraNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val extras = sbn.notification.extras
        val app = runCatching {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(sbn.packageName, 0)).toString()
        }.getOrDefault(sbn.packageName)
        (application as SpectraApp).graph.recentNotifications.offer(
            Posted(
                packageName = sbn.packageName,
                app = app,
                title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty(),
                text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty(),
                ts = sbn.postTime,
                ongoing = sbn.isOngoing,
                groupSummary = (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0,
                transport = sbn.notification.category == Notification.CATEGORY_TRANSPORT,
                secret = sbn.notification.visibility == Notification.VISIBILITY_SECRET,
            ),
        )
    }
}
