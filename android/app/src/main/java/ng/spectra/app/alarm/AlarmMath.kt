package ng.spectra.app.alarm

import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

/** When an alarm repeats. Days are 0 for Sunday to 6 for Saturday, as on the server. */
sealed interface Repeat {
    data object Once : Repeat
    data object Daily : Repeat
    data object Weekdays : Repeat
    data class Days(val days: Set<Int>) : Repeat
}

data class Alarm(
    val id: Long,
    /** HH:MM, 24 hour. */
    val time: String,
    val repeat: Repeat,
    val label: String = "",
    val snoozeMinutes: Int = 9,
    val enabled: Boolean = true,
    /** "Must wake me": the server follows it, tells him on his main channel if it is not dismissed, and tells anyone he authorised. */
    val escalate: Boolean = false,
)

sealed interface EscalationStep {
    data object RingAgain : EscalationStep
    data object Stop : EscalationStep
}

data class Snoozed(val ringAt: Long, val count: Int)

/** The scheduling rules, free of Android so they can be tested on the desk. They mirror lib/spectra/alarms.js. */
object AlarmMath {
    const val RING_AGAIN_AFTER_MS = 2 * 60_000L
    /** She rings this many times, two minutes apart, before she gives up and leaves the rest to the server's message. */
    const val MAX_RINGS = 3

    private val timePattern = Regex("^([01]\\d|2[0-3]):([0-5]\\d)$")

    private fun parse(time: String): LocalTime? {
        val match = timePattern.matchEntire(time) ?: return null
        return LocalTime.of(match.groupValues[1].toInt(), match.groupValues[2].toInt())
    }

    private fun allowedDays(repeat: Repeat): Set<Int> = when (repeat) {
        Repeat.Once, Repeat.Daily -> setOf(0, 1, 2, 3, 4, 5, 6)
        Repeat.Weekdays -> setOf(1, 2, 3, 4, 5)
        is Repeat.Days -> repeat.days
    }

    /** The next time this alarm rings strictly after [now], or null when its time is not valid. */
    fun nextRing(alarm: Alarm, now: Long, zone: ZoneId): Long? {
        val time = parse(alarm.time) ?: return null
        val allowed = allowedDays(alarm.repeat)
        val start = ZonedDateTime.ofInstant(java.time.Instant.ofEpochMilli(now), zone).toLocalDate()
        for (offset in 0..7) {
            val date = start.plusDays(offset.toLong())
            // java DayOfWeek is Monday 1 to Sunday 7; the server counts Sunday as 0.
            if (date.dayOfWeek.value % 7 !in allowed) continue
            val candidate = ZonedDateTime.of(date, time, zone).toInstant().toEpochMilli()
            if (candidate > now) return candidate
        }
        return null
    }

    fun snooze(ringAt: Long, now: Long, minutes: Int, count: Int): Snoozed =
        Snoozed(maxOf(ringAt, now) + maxOf(1, minutes) * 60_000L, count + 1)

    /** What to do when an alarm has rung [rings] times without being dismissed. */
    fun escalation(rings: Int): EscalationStep = if (rings < MAX_RINGS + 1) EscalationStep.RingAgain else EscalationStep.Stop

    private val dayNames = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")

    /** What the server sends for repeat: once, daily, weekdays, or day names like "mon,wed,fri". Anything else is once. */
    fun parseRepeat(text: String?): Repeat {
        val clean = text?.trim()?.lowercase().orEmpty()
        if (clean == "daily" || clean == "every day") return Repeat.Daily
        if (clean == "weekdays") return Repeat.Weekdays
        val days = clean.split(",", " ").map { it.trim().take(3) }.mapNotNull { name -> dayNames.indexOf(name).takeIf { it >= 0 } }.toSet()
        return if (days.isNotEmpty()) Repeat.Days(days) else Repeat.Once
    }

    fun validate(alarm: Alarm): Boolean {
        if (parse(alarm.time) == null) return false
        if (alarm.label.length > 80) return false
        if (alarm.repeat is Repeat.Days && (alarm.repeat.days.isEmpty() || alarm.repeat.days.any { it !in 0..6 })) return false
        return true
    }
}
