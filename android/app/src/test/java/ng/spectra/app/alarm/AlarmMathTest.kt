package ng.spectra.app.alarm

import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlarmMathTest {
    private val lagos = ZoneId.of("Africa/Lagos")
    private fun at(day: Int, hour: Int, minute: Int) = ZonedDateTime.of(2026, 12, day, hour, minute, 0, 0, lagos).toInstant().toEpochMilli()

    @Test
    fun aOneOffAlarmRingsAtTheNextTimeTodayIfAheadAndTomorrowIfNot() {
        val alarm = Alarm(id = 1, time = "05:30", repeat = Repeat.Once)
        assertEquals(at(10, 5, 30), AlarmMath.nextRing(alarm, at(10, 4, 0), lagos))
        assertEquals(at(11, 5, 30), AlarmMath.nextRing(alarm, at(10, 6, 0), lagos))
        assertEquals(at(11, 5, 30), AlarmMath.nextRing(alarm, at(10, 5, 30), lagos))
    }

    @Test
    fun dailyWeekdayAndCustomRepeatsPickTheRightDay() {
        // 11 December 2026 is a Friday.
        assertEquals(at(12, 6, 0), AlarmMath.nextRing(Alarm(1, "06:00", Repeat.Daily), at(11, 6, 1), lagos))
        assertEquals(at(14, 6, 0), AlarmMath.nextRing(Alarm(1, "06:00", Repeat.Weekdays), at(11, 6, 1), lagos))
        assertEquals(at(13, 6, 0), AlarmMath.nextRing(Alarm(1, "06:00", Repeat.Days(setOf(0, 3))), at(11, 6, 0), lagos))
    }

    @Test
    fun aBadTimeHasNoNextRing() {
        assertNull(AlarmMath.nextRing(Alarm(1, "25:00", Repeat.Once), at(10, 4, 0), lagos))
        assertNull(AlarmMath.nextRing(Alarm(1, "7:5", Repeat.Once), at(10, 4, 0), lagos))
    }

    @Test
    fun snoozingMovesTheRingAndCountsIt() {
        val first = AlarmMath.snooze(ringAt = 1_000L, now = 1_000L, minutes = 9, count = 0)
        assertEquals(1_000L + 9 * 60_000L, first.ringAt)
        assertEquals(1, first.count)
        assertEquals(2, AlarmMath.snooze(first.ringAt, first.ringAt, 9, first.count).count)
    }

    @Test
    fun escalationRingsAgainThenIsDoneAfterTheLimit() {
        assertEquals(EscalationStep.RingAgain, AlarmMath.escalation(rings = 1))
        assertEquals(EscalationStep.RingAgain, AlarmMath.escalation(rings = 2))
        assertEquals(EscalationStep.Stop, AlarmMath.escalation(rings = 4))
        assertTrue(AlarmMath.RING_AGAIN_AFTER_MS > 0)
    }

    @Test
    fun theServersWordsForARepeatBecomeARepeat() {
        assertEquals(Repeat.Once, AlarmMath.parseRepeat(null))
        assertEquals(Repeat.Once, AlarmMath.parseRepeat("once"))
        assertEquals(Repeat.Daily, AlarmMath.parseRepeat("Daily"))
        assertEquals(Repeat.Weekdays, AlarmMath.parseRepeat("weekdays"))
        assertEquals(Repeat.Days(setOf(1, 3, 5)), AlarmMath.parseRepeat("mon, wed,fri"))
        assertEquals(Repeat.Days(setOf(0)), AlarmMath.parseRepeat("Sunday"))
        assertEquals(Repeat.Once, AlarmMath.parseRepeat("sometimes"))
    }

    @Test
    fun theMemoryStoreKeepsReplacesAndRemoves() {
        val store = MemoryAlarmStore()
        store.put(Alarm(1, "05:30", Repeat.Once))
        store.put(Alarm(1, "06:00", Repeat.Daily))
        assertEquals(1, store.all().size)
        assertEquals("06:00", store.get(1)?.time)
        store.remove(1)
        assertNull(store.get(1))
    }

    @Test
    fun aValidAlarmNeedsARealTimeAndAShortLabel() {
        assertTrue(AlarmMath.validate(Alarm(1, "07:05", Repeat.Daily, label = "Gym")))
        assertTrue(!AlarmMath.validate(Alarm(1, "07:05", Repeat.Daily, label = "x".repeat(200))))
        assertTrue(!AlarmMath.validate(Alarm(1, "99:99", Repeat.Daily)))
        assertTrue(!AlarmMath.validate(Alarm(1, "07:05", Repeat.Days(emptySet()))))
    }
}
