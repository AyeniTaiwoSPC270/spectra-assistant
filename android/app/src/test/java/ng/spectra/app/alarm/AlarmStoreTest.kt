package ng.spectra.app.alarm

import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// org.json is only real under Robolectric, so these run there.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlarmStoreTest {
    @Test
    fun alarmsSurviveBeingSavedAndReadBack() {
        val alarms = listOf(
            Alarm(1, "05:30", Repeat.Once, "Run"),
            Alarm(2, "07:00", Repeat.Weekdays, snoozeMinutes = 5),
            Alarm(3, "22:15", Repeat.Days(setOf(0, 6)), enabled = false),
            Alarm(4, "04:45", Repeat.Once, "Flight", escalate = true),
        )
        assertEquals(alarms, decodeAlarms(encodeAlarms(alarms)))
        // An alarm saved before the flag existed is not one that escalates.
        assertEquals(false, decodeAlarms("""[{"id":9,"time":"06:00","repeat":"once"}]""").single().escalate)
        assertEquals(emptyList<Alarm>(), decodeAlarms(null))
        assertEquals(emptyList<Alarm>(), decodeAlarms("not json"))
    }

    @Test
    fun thePhonesOwnStoreKeepsReplacesAndForgets() {
        val store = PrefsAlarmStore(ApplicationProvider.getApplicationContext())
        store.put(Alarm(10, "05:30", Repeat.Once, "Run"))
        store.put(Alarm(10, "06:00", Repeat.Daily, "Run"))
        store.put(Alarm(11, "08:00", Repeat.Weekdays))
        assertEquals(2, store.all().size)
        assertEquals("06:00", store.get(10)?.time)
        store.remove(10)
        assertEquals(listOf(11L), store.all().map { it.id })
    }
}
