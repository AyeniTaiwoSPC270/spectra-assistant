package ng.spectra.app.alarm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** The alarms the app holds a copy of, so a phone that is offline still rings. Kept on the phone only. */
interface AlarmStore {
    fun all(): List<Alarm>
    fun get(id: Long): Alarm?
    fun put(alarm: Alarm)
    fun remove(id: Long)
}

fun encodeRepeat(repeat: Repeat): String = when (repeat) {
    Repeat.Once -> "once"
    Repeat.Daily -> "daily"
    Repeat.Weekdays -> "weekdays"
    is Repeat.Days -> "days:" + repeat.days.sorted().joinToString(",")
}

fun decodeRepeat(text: String): Repeat = when {
    text == "daily" -> Repeat.Daily
    text == "weekdays" -> Repeat.Weekdays
    text.startsWith("days:") -> Repeat.Days(text.removePrefix("days:").split(",").mapNotNull { it.toIntOrNull() }.toSet())
    else -> Repeat.Once
}

fun encodeAlarms(alarms: List<Alarm>): String = JSONArray().also { array ->
    alarms.forEach { alarm ->
        array.put(
            JSONObject()
                .put("id", alarm.id)
                .put("time", alarm.time)
                .put("repeat", encodeRepeat(alarm.repeat))
                .put("label", alarm.label)
                .put("snooze", alarm.snoozeMinutes)
                .put("enabled", alarm.enabled)
                .put("escalate", alarm.escalate),
        )
    }
}.toString()

fun decodeAlarms(text: String?): List<Alarm> {
    if (text.isNullOrBlank()) return emptyList()
    return runCatching {
        val array = JSONArray(text)
        (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            Alarm(
                id = item.getLong("id"),
                time = item.getString("time"),
                repeat = decodeRepeat(item.optString("repeat", "once")),
                label = item.optString("label", ""),
                snoozeMinutes = item.optInt("snooze", 9),
                enabled = item.optBoolean("enabled", true),
                escalate = item.optBoolean("escalate", false),
            )
        }
    }.getOrDefault(emptyList())
}

class PrefsAlarmStore(context: Context) : AlarmStore {
    private val prefs = context.applicationContext.getSharedPreferences("alarms", Context.MODE_PRIVATE)

    override fun all(): List<Alarm> = decodeAlarms(prefs.getString("items", null))
    override fun get(id: Long): Alarm? = all().firstOrNull { it.id == id }

    override fun put(alarm: Alarm) {
        prefs.edit().putString("items", encodeAlarms(all().filter { it.id != alarm.id } + alarm)).apply()
    }

    override fun remove(id: Long) {
        prefs.edit().putString("items", encodeAlarms(all().filter { it.id != id })).apply()
    }
}

/** A store in memory, for tests. */
class MemoryAlarmStore : AlarmStore {
    private val items = LinkedHashMap<Long, Alarm>()
    override fun all(): List<Alarm> = items.values.toList()
    override fun get(id: Long): Alarm? = items[id]
    override fun put(alarm: Alarm) {
        items[alarm.id] = alarm
    }

    override fun remove(id: Long) {
        items.remove(id)
    }
}
