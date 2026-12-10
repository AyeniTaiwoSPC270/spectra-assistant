package ng.spectra.app.phone

import android.content.Intent
import android.net.Uri
import android.provider.AlarmClock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.Instant
import java.time.ZoneId
import ng.spectra.app.alarm.Alarm
import ng.spectra.app.alarm.AlarmMath
import ng.spectra.app.alarm.AlarmScheduler
import ng.spectra.app.alarm.AlarmStore
import ng.spectra.app.alarm.encodeRepeat
import ng.spectra.app.control.DeviceStep
import ng.spectra.app.control.StepResult

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.number(key: String): Int? = (this[key] as? JsonPrimitive)?.intOrNull
private fun clip(text: String, max: Int) = if (text.length > max) text.take(max - 1).trimEnd() + "…" else text

data class CalRow(val title: String?, val begin: Long, val end: Long?, val location: String?, val allDay: Boolean)

fun interface CalendarRows {
    fun between(start: Long, end: Long): List<CalRow>
}

/** Reads the next few days of the calendar. Read-only: she can see what is on, never change it. */
class CalendarHandler(private val rows: CalendarRows, private val zone: ZoneId, private val now: () -> Long) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val days = (args.number("days") ?: 1).coerceIn(1, 14)
        val start = now()
        val found = rows.between(start, start + days * DAY_MS).sortedBy { it.begin }.take(30)
        fun iso(ms: Long) = Instant.ofEpochMilli(ms).atZone(zone).toOffsetDateTime().toString()
        return buildJsonObject {
            putJsonArray("events") {
                found.forEach { row ->
                    add(
                        buildJsonObject {
                            put("title", clip(row.title?.takeIf { it.isNotBlank() } ?: "(no title)", 200))
                            put("start", iso(row.begin))
                            row.end?.let { put("end", iso(it)) }
                            row.location?.takeIf { it.isNotBlank() }?.let { put("location", clip(it, 200)) }
                            if (row.allDay) put("allDay", true)
                        },
                    )
                }
            }
        }
    }

    private companion object {
        const val DAY_MS = 24L * 60 * 60 * 1000
    }
}

data class ContactRow(val name: String, val phones: List<String>, val emails: List<String>)

fun interface ContactRows {
    fun search(query: String, limit: Int): List<ContactRow>
}

/** Finds a contact by name. A search of fewer than two letters returns nothing: she never gets the whole address book. */
class ContactsHandler(private val rows: ContactRows) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val query = args.text("query")?.trim().orEmpty()
        val found = if (query.length < 2) emptyList() else rows.search(query, 10).take(10)
        return buildJsonObject {
            putJsonArray("contacts") {
                found.forEach { row ->
                    add(
                        buildJsonObject {
                            put("name", clip(row.name, 120))
                            row.phones.map { it.trim() }.filter { it.isNotEmpty() }.take(5).takeIf { it.isNotEmpty() }?.let { list -> putJsonArray("phones") { list.forEach { add(clip(it, 40)) } } }
                            row.emails.map { it.trim() }.filter { it.isNotEmpty() }.take(5).takeIf { it.isNotEmpty() }?.let { list -> putJsonArray("emails") { list.forEach { add(clip(it, 120)) } } }
                        },
                    )
                }
            }
        }
    }
}

/** What the phone showed lately, newest first, optionally for one app. */
class NotificationsHandler(private val store: RecentNotifications) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val limit = (args.number("limit") ?: 15).coerceIn(1, 30)
        val app = args.text("app")?.trim()?.takeIf { it.isNotEmpty() }
        val found = store.recent().filter { app == null || it.app.contains(app, ignoreCase = true) }.take(limit)
        return buildJsonObject {
            putJsonArray("items") {
                found.forEach { seen ->
                    add(
                        buildJsonObject {
                            put("app", clip(seen.app, 80))
                            put("title", clip(seen.title, 200))
                            put("text", clip(seen.text, 600))
                            put("ts", seen.ts)
                        },
                    )
                }
            }
        }
    }
}

/** Puts a screen in front of the owner; the system decides how, and whether he sees it at once. */
interface ScreenOpener {
    fun offer(intent: Intent, title: String, body: String)
}

private val AlarmTime = Regex("^([01]\\d|2[0-3]):([0-5]\\d)$")

/** Asks the clock app to show an alarm for a time. He still taps save; nothing is set behind his back. */
class AlarmHandler(private val opener: ScreenOpener) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val time = args.text("time") ?: throw IllegalArgumentException("time")
        val match = AlarmTime.matchEntire(time) ?: throw IllegalArgumentException("time")
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, match.groupValues[1].toInt())
            .putExtra(AlarmClock.EXTRA_MINUTES, match.groupValues[2].toInt())
            .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
        args.text("label")?.takeIf { it.isNotBlank() }?.let { intent.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
        opener.offer(intent, "Spectra wants to set an alarm for $time", "Tap to see it and save it.")
        return buildJsonObject { put("opened", true) }
    }
}

/**
 * Sets a real alarm that rings at the exact time (set by chat, with an optional repeat), and answers
 * when it will ring. It is her own alarm, so it rings with the phone locked and comes back after a restart.
 */
class NativeAlarmHandler(
    private val store: AlarmStore,
    private val scheduler: AlarmScheduler,
    private val nextId: () -> Long = System::currentTimeMillis,
) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val time = args.text("time") ?: throw IllegalArgumentException("time")
        val alarm = Alarm(
            id = nextId(),
            time = time,
            repeat = AlarmMath.parseRepeat(args.text("repeat")),
            label = args.text("label").orEmpty().trim(),
            snoozeMinutes = (args.number("snooze_minutes") ?: 9).coerceIn(1, 30),
            escalate = (args["escalate"] as? JsonPrimitive)?.booleanOrNull == true,
        )
        if (!AlarmMath.validate(alarm)) throw IllegalArgumentException("alarm")
        store.put(alarm)
        val at = scheduler.schedule(alarm) ?: throw IllegalArgumentException("alarm")
        return buildJsonObject {
            put("set", true)
            put("id", alarm.id)
            put("rings_at", at)
            put("repeat", encodeRepeat(alarm.repeat))
        }
    }
}

/**
 * Phone control: `start` and `stop` switch a session on and off (a notification shows while it is on),
 * and `step` does one thing inside it. The phone applies its own gate, so a refusal never depends on the server.
 */
class ControlHandler(
    private val start: () -> Unit,
    private val stop: () -> Unit,
    private val run: (DeviceStep, String?) -> StepResult,
    private val isOn: () -> Boolean,
) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        return when (args.text("action")) {
            "start" -> {
                start()
                buildJsonObject { put("session", "on") }
            }
            "stop" -> {
                stop()
                buildJsonObject { put("session", "off") }
            }
            "step" -> {
                if (!isOn()) return buildJsonObject { put("outcome", "session_off") }
                val kind = args.text("kind") ?: throw IllegalArgumentException("kind")
                val step = DeviceStep(
                    kind = kind,
                    app = args.text("app"),
                    field = args.text("field"),
                    approved = (args["approved"] as? JsonPrimitive)?.contentOrNull == "true",
                )
                val result = run(step, args.text("text"))
                buildJsonObject {
                    put("outcome", result.outcome.name.replaceFirstChar { it.lowercase() })
                    result.detail?.let { put("detail", clip(it, 2000)) }
                }
            }
            else -> throw IllegalArgumentException("action")
        }
    }
}

/** Opens the messaging app with the words ready. Nothing is sent: he taps send himself. */
class TextHandler(private val opener: ScreenOpener) : PhoneHandler {
    override suspend fun handle(args: JsonObject): JsonElement {
        val body = args.text("text")?.takeIf { it.isNotBlank() } ?: throw IllegalArgumentException("text")
        // A number goes in as the recipient; a name does not (the owner picks who it goes to).
        val digits = args.text("to").orEmpty().filter { it.isDigit() || it == '+' }
        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${if (digits.count { it.isDigit() } >= 5) digits else ""}")).putExtra("sms_body", body)
        opener.offer(intent, "Spectra has a text ready", "Tap to open it and press send.")
        return buildJsonObject { put("opened", true) }
    }
}
