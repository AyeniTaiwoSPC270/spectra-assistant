package ng.spectra.app.phone

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import ng.spectra.app.link.Notifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PhoneAndroidTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun herOwnOngoingGroupedMediaSecretAndEmptyNotificationsAreNeverKept() {
        val store = RecentNotifications("ng.spectra.app")
        store.offer(Posted("ng.spectra.app", "Spectra", "Plan ready", "x", 1))
        store.offer(Posted("a", "Downloads", "Downloading", "40%", 2, ongoing = true))
        store.offer(Posted("b", "Mail", "3 new messages", "", 3, groupSummary = true))
        store.offer(Posted("c", "Music", "Now playing", "A song", 4, transport = true))
        store.offer(Posted("d", "Bank", "Hidden", "private", 5, secret = true))
        store.offer(Posted("e", "Blank", "", "  ", 6))
        assertTrue(store.recent().isEmpty())
    }

    @Test
    fun theRecentOnesAreKeptNewestFirstUpToTheCapacity() {
        val store = RecentNotifications("ng.spectra.app", capacity = 3)
        (1L..5L).forEach { store.offer(Posted("p$it", "App $it", "Title $it", "Text $it", it)) }
        assertEquals(listOf(5L, 4L, 3L), store.recent().map { it.ts })
    }

    @Test
    fun withTheAppOnScreenTheScreenOpensAtOnce() {
        val opener = AndroidScreenOpener(context, { true }, Notifier(context))
        opener.offer(Intent(Intent.ACTION_VIEW).setData(android.net.Uri.parse("smsto:")), "Title", "Body")
        assertNotNull(shadowOf(context as android.app.Application).nextStartedActivity)
        assertTrue(shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications.isEmpty())
    }

    @Test
    fun withTheAppInTheBackgroundANotificationWaitsInsteadAndNothingOpens() {
        val opener = AndroidScreenOpener(context, { false }, Notifier(context))
        opener.offer(Intent(Intent.ACTION_VIEW).setData(android.net.Uri.parse("smsto:")), "Spectra has a text ready", "Tap to open it and press send.")
        assertNull(shadowOf(context as android.app.Application).nextStartedActivity)
        val posted = shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications.single()
        assertEquals("Spectra has a text ready", posted.extras.getCharSequence(android.app.Notification.EXTRA_TITLE).toString())
        assertTrue("the tap opens the screen, as an immutable intent", (shadowOf(posted.contentIntent).flags and PendingIntent.FLAG_IMMUTABLE) != 0)
    }

    @Test
    fun theForegroundTrackerCountsStartedActivities() {
        val tracker = ForegroundTracker()
        assertEquals(false, tracker.isForeground)
        val activity = org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).get()
        tracker.onActivityStarted(activity)
        assertEquals(true, tracker.isForeground)
        tracker.onActivityStopped(activity)
        tracker.onActivityStopped(activity)
        assertEquals(false, tracker.isForeground)
    }
}
