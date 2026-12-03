package ng.spectra.app.phone

import android.content.Intent
import android.provider.AlarmClock
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HandlersTest {
    private val none = JsonObject(emptyMap())
    private fun args(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) = buildJsonObject(build)

    private val day = 24L * 60 * 60 * 1000
    private val now = 1_800_000_000_000L

    private class Rows(val rows: List<CalRow>) : CalendarRows {
        var range: Pair<Long, Long>? = null
        override fun between(start: Long, end: Long): List<CalRow> {
            range = start to end
            return rows
        }
    }

    private class Opened : ScreenOpener {
        val offers = mutableListOf<Triple<Intent, String, String>>()
        override fun offer(intent: Intent, title: String, body: String) {
            offers += Triple(intent, title, body)
        }
    }

    @Test
    fun theCalendarAsksForTheNextDayByDefaultAndNeverMoreThanFourteen() = runBlocking {
        val rows = Rows(emptyList())
        val handler = CalendarHandler(rows, ZoneId.of("Africa/Lagos")) { now }
        handler.handle(none)
        assertEquals(now to now + day, rows.range)
        handler.handle(args { put("days", 99) })
        assertEquals(now to now + 14 * day, rows.range)
        handler.handle(args { put("days", 0) })
        assertEquals(now to now + day, rows.range)
    }

    @Test
    fun calendarEventsAreSortedClippedAndTimedInTheOwnersZone() = runBlocking {
        val begin = 1_796_284_800_000L // 2026-12-03T08:00:00Z
        val rows = Rows(
            listOf(
                CalRow("Later", begin + 3_600_000, null, null, false),
                CalRow(null, begin, begin + 1_800_000, "Room 4", false),
                CalRow("x".repeat(500), begin + 7_200_000, null, "", true),
            ),
        )
        val events = CalendarHandler(rows, ZoneId.of("Africa/Lagos")) { now }.handle(none).jsonObject["events"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf("(no title)", "Later", "x".repeat(199) + "…"), events.map { it["title"]!!.jsonPrimitive.content })
        assertEquals("2026-12-03T09:00+01:00", events[0]["start"]!!.jsonPrimitive.content)
        assertEquals("2026-12-03T09:30+01:00", events[0]["end"]!!.jsonPrimitive.content)
        assertEquals("Room 4", events[0]["location"]!!.jsonPrimitive.content)
        assertNull(events[1]["end"])
        assertEquals(JsonPrimitive(true), events[2]["allDay"])
        assertNull("an empty location is left out", events[2]["location"])
    }

    @Test
    fun atMostThirtyEventsComeBack() = runBlocking {
        val rows = Rows((1..60).map { CalRow("e$it", now + it, null, null, false) })
        val events = CalendarHandler(rows, ZoneId.of("UTC")) { now }.handle(none).jsonObject["events"]!!.jsonArray
        assertEquals(30, events.size)
    }

    @Test
    fun aContactSearchOfOneLetterReturnsNothingAndNeverTouchesTheAddressBook() = runBlocking {
        var searched = false
        val handler = ContactsHandler { _, _ -> searched = true; emptyList() }
        val result = handler.handle(args { put("query", "a") }).jsonObject["contacts"]!!.jsonArray
        assertTrue(result.isEmpty())
        assertFalse(searched)
    }

    @Test
    fun contactsComeBackWithCappedNumbersAndEmails() = runBlocking {
        var asked: Pair<String, Int>? = null
        val handler = ContactsHandler { query, limit ->
            asked = query to limit
            listOf(ContactRow("Ada Lovelace", (1..8).map { "+23480000000$it" }, listOf(" ada@example.com ", "")), ContactRow("Ada Two", emptyList(), emptyList()))
        }
        val contacts = handler.handle(args { put("query", " Ada ") }).jsonObject["contacts"]!!.jsonArray.map { it.jsonObject }
        assertEquals("Ada" to 10, asked)
        assertEquals(5, contacts[0]["phones"]!!.jsonArray.size)
        assertEquals(listOf("ada@example.com"), contacts[0]["emails"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertNull("a contact with no numbers has no phones key", contacts[1]["phones"])
    }

    @Test
    fun notificationsComeNewestFirstFilteredByAppAndLimited() = runBlocking {
        val store = RecentNotifications()
        store.offer(Posted("a", "Bank", "Alert", "Payment received", 1))
        store.offer(Posted("b", "Chat", "Ada", "Running late", 2))
        store.offer(Posted("c", "Bank", "Security", "New sign-in", 3))
        val handler = NotificationsHandler(store)
        suspend fun apps(vararg pairs: Pair<String, Any>) = handler.handle(args { pairs.forEach { (key, value) -> if (value is Int) put(key, value) else put(key, value as String) } }).jsonObject["items"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf(3L, 2L, 1L), apps().map { it["ts"]!!.jsonPrimitive.content.toLong() })
        assertEquals(listOf("Security", "Alert"), apps("app" to "bank").map { it["title"]!!.jsonPrimitive.content })
        assertEquals(1, apps("limit" to 1).size)
    }

    @Test
    fun anAlarmAsksTheClockAppToShowItsScreenAndNothingIsSet() = runBlocking {
        val opener = Opened()
        val result = AlarmHandler(opener).handle(args { put("time", "07:30"); put("label", "Gym") })
        assertEquals(JsonPrimitive(true), result.jsonObject["opened"])
        val (intent, title, _) = opener.offers.single()
        assertEquals(AlarmClock.ACTION_SET_ALARM, intent.action)
        assertEquals(7, intent.getIntExtra(AlarmClock.EXTRA_HOUR, -1))
        assertEquals(30, intent.getIntExtra(AlarmClock.EXTRA_MINUTES, -1))
        assertEquals("Gym", intent.getStringExtra(AlarmClock.EXTRA_MESSAGE))
        assertFalse("the clock screen must show so he taps save", intent.getBooleanExtra(AlarmClock.EXTRA_SKIP_UI, true))
        assertTrue(title.contains("07:30"))
    }

    @Test
    fun aBadAlarmTimeIsRefused() = runBlocking {
        val opener = Opened()
        for (time in listOf("25:99", "7:30", "", "noon")) {
            try {
                AlarmHandler(opener).handle(args { put("time", time) })
                fail("accepted $time")
            } catch (e: IllegalArgumentException) {
                // refused
            }
        }
        assertTrue(opener.offers.isEmpty())
    }

    @Test
    fun aTextIsOpenedWithTheWordsReadyAndNeverSent() = runBlocking {
        val opener = Opened()
        TextHandler(opener).handle(args { put("to", "+234 801 234 5678"); put("text", "Running late") })
        val intent = opener.offers.single().first
        assertEquals(Intent.ACTION_SENDTO, intent.action)
        assertEquals("smsto:+2348012345678", intent.dataString)
        assertEquals("Running late", intent.getStringExtra("sms_body"))
    }

    @Test
    fun aNameInsteadOfANumberLeavesTheRecipientForTheOwnerToPick() = runBlocking {
        val opener = Opened()
        TextHandler(opener).handle(args { put("to", "Ada"); put("text", "Running late") })
        assertEquals("smsto:", opener.offers.single().first.dataString)
        try {
            TextHandler(opener).handle(args { put("to", "Ada"); put("text", "  ") })
            fail("accepted empty words")
        } catch (e: IllegalArgumentException) {
            // refused
        }
    }
}
