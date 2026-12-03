package ng.spectra.app.link

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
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
class NotifierTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private val notifier get() = Notifier(context)

    private fun plan(actions: List<NotifyAction>, id: Long = 5, channel: NotifyChannel = NotifyChannel.Needs, text: String = "post_message to Ada: running late") =
        NotifyPlan(channel, "Needs you", text, actions, runId = 12, noticeId = id)

    private fun posted(id: Int): Notification = shadowOf(manager).getNotification(id)

    @Test
    fun theChannelsAreMadeWithTheRightLoudness() {
        notifier.ensureChannels()
        assertEquals(NotificationManager.IMPORTANCE_HIGH, manager.getNotificationChannel("needs").importance)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, manager.getNotificationChannel("briefings").importance)
        assertEquals(NotificationManager.IMPORTANCE_LOW, manager.getNotificationChannel("updates").importance)
        assertEquals(NotificationManager.IMPORTANCE_MIN, manager.getNotificationChannel("link").importance)
    }

    @Test
    fun aNeedsNoticeCarriesItsTextAndTwoButtons() {
        notifier.show(plan(listOf(NotifyAction.Approve, NotifyAction.Reject)))
        val notification = posted(5)
        assertEquals("Needs you", notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals("post_message to Ada: running late", notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals(listOf("Approve", "Reject"), notification.actions.map { it.title.toString() })
        assertEquals("needs", notification.channelId)
    }

    @Test
    fun nothingFromTheNoticeShowsOnALockedScreen() {
        notifier.show(plan(listOf(NotifyAction.GoAhead, NotifyAction.Open), text = "Plan ready for \"Pay the school fees\""))
        val notification = posted(5)
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility)
        val publicVersion = notification.publicVersion
        assertNotNull(publicVersion)
        assertEquals("Spectra has something for you", publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertTrue("the public text must not leak the notice", !publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("school"))
    }

    @Test
    fun theChangingButtonsNeedAnUnlockedPhoneAndOpenJustOpens() {
        notifier.show(plan(listOf(NotifyAction.Approve, NotifyAction.Open)))
        val actions = posted(5).actions
        assertTrue("approve needs the phone unlocked", actions[0].isAuthenticationRequired)
        assertTrue("open does not change anything, so needs no unlock", !actions[1].isAuthenticationRequired)
    }

    @Test
    fun theButtonsGoToTheReceiverWithTheTaskAndTheNotification() {
        notifier.show(plan(listOf(NotifyAction.GoAhead)))
        val pending = posted(5).actions.single().actionIntent
        val sent = shadowOf(pending)
        assertTrue(sent.isBroadcastIntent)
        val intent = sent.savedIntent
        assertEquals(NotificationActionReceiver.GO_AHEAD, intent.action)
        assertEquals(12L, intent.getLongExtra(NotificationActionReceiver.EXTRA_RUN, 0))
        assertEquals(5, intent.getIntExtra(NotificationActionReceiver.EXTRA_NOTIFICATION, 0))
        assertTrue("immutable", (sent.flags and PendingIntent.FLAG_IMMUTABLE) != 0)
    }

    @Test
    fun showingTheSameNoticeTwiceReplacesItInsteadOfDuplicating() {
        notifier.show(plan(listOf(NotifyAction.Open), id = 9))
        notifier.show(plan(listOf(NotifyAction.Open), id = 9, text = "A newer line"))
        assertEquals(1, shadowOf(manager).allNotifications.size)
        assertEquals("A newer line", posted(9).extras.getCharSequence(Notification.EXTRA_TEXT).toString())
    }

    @Test
    fun anAmbiguousChoiceReplacesTheNotificationWithAPointerAndNoButtons() {
        notifier.show(plan(listOf(NotifyAction.Approve, NotifyAction.Reject), id = 7))
        notifier.showNeedsChoice(7)
        val notification = posted(7)
        assertEquals("Needs a closer look", notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertNull(notification.actions)
        assertEquals(1, shadowOf(manager).allNotifications.size)
    }

    @Test
    fun cancellingRemovesIt() {
        notifier.show(plan(listOf(NotifyAction.Open), id = 3))
        notifier.cancel(3)
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
    }

    @Test
    fun theListeningNotificationIsOngoingAndHasAStopButton() {
        val stop = PendingIntent.getService(context, 0, Intent(context, LinkService::class.java).setAction(LinkService.ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = notifier.listening(stop)
        assertTrue((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0)
        assertEquals(listOf("Stop listening"), notification.actions.map { it.title.toString() })
        assertEquals("Spectra is listening for updates", notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
    }
}
