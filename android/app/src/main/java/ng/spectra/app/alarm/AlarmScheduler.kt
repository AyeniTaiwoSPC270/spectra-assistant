package ng.spectra.app.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import java.time.ZoneId
import ng.spectra.app.MainActivity

/**
 * Sets the phone's own alarm-clock alarms, which ring at the exact time when the phone is locked,
 * asleep or saving battery, and show in the system clock icon. No special permission is needed.
 * The regular ring and a snooze or ring-again use separate slots so one never replaces the other.
 */
class AlarmScheduler(
    private val context: Context,
    private val zone: ZoneId = ZoneId.systemDefault(),
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val manager = context.getSystemService(AlarmManager::class.java)

    private fun slot(id: Long, again: Boolean) = (id * 10 + if (again) 1 else 0).toInt()

    private fun ringIntent(alarmId: Long, again: Boolean, rings: Int) =
        PendingIntent.getBroadcast(
            context,
            slot(alarmId, again),
            Intent(context, AlarmReceiver::class.java)
                .setAction(AlarmReceiver.ACTION_RING)
                .putExtra(AlarmReceiver.EXTRA_ID, alarmId)
                .putExtra(AlarmReceiver.EXTRA_RINGS, rings),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    private fun showIntent() =
        PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    /** The next regular ring for this alarm, or null when it is off or its time is not valid. */
    fun schedule(alarm: Alarm): Long? {
        cancelRegular(alarm.id)
        if (!alarm.enabled) return null
        val at = AlarmMath.nextRing(alarm, now(), zone) ?: return null
        manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, showIntent()), ringIntent(alarm.id, again = false, rings = 1))
        return at
    }

    /** A snooze or ring-again at an exact time; [rings] counts how many times it has rung so far. */
    fun scheduleAgain(alarmId: Long, at: Long, rings: Int) {
        manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, showIntent()), ringIntent(alarmId, again = true, rings = rings))
    }

    fun cancelAgain(alarmId: Long) = manager.cancel(ringIntent(alarmId, again = true, rings = 0))

    private fun cancelRegular(alarmId: Long) = manager.cancel(ringIntent(alarmId, again = false, rings = 0))

    fun cancel(alarmId: Long) {
        cancelRegular(alarmId)
        cancelAgain(alarmId)
    }

    /** After a restart or an update the system has forgotten them all. */
    fun rescheduleAll(store: AlarmStore) = store.all().forEach { schedule(it) }
}
