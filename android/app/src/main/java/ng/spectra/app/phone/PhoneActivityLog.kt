package ng.spectra.app.phone

import android.content.SharedPreferences
import ng.spectra.app.data.Power
import org.json.JSONArray
import org.json.JSONObject

/**
 * What she has asked this phone for, kept on this phone only: the time, which power, and whether it
 * was answered, refused or failed. Never what was asked or what was found. The last fifty.
 */
class PhoneActivityLog(private val prefs: SharedPreferences?, private val now: () -> Long = System::currentTimeMillis) {
    data class Entry(val ts: Long, val power: Power, val outcome: String)

    private var memory = listOf<Entry>()

    fun record(power: Power, outcome: String) {
        val next = (listOf(Entry(now(), power, outcome)) + entries()).take(LIMIT)
        memory = next
        prefs?.edit()?.putString(KEY, JSONArray().also { array ->
            next.forEach { array.put(JSONObject().put("ts", it.ts).put("power", it.power.key).put("outcome", it.outcome)) }
        }.toString())?.apply()
    }

    /** Newest first. */
    fun entries(): List<Entry> {
        val stored = prefs?.getString(KEY, null) ?: return memory
        return runCatching {
            val array = JSONArray(stored)
            (0 until array.length()).mapNotNull { index ->
                val item = array.getJSONObject(index)
                Power.forCapability(item.getString("power"))?.let { Entry(item.getLong("ts"), it, item.getString("outcome")) }
            }
        }.getOrDefault(emptyList())
    }

    fun clear() {
        memory = emptyList()
        prefs?.edit()?.remove(KEY)?.apply()
    }

    private companion object {
        const val KEY = "phone_activity"
        const val LIMIT = 50
    }
}
