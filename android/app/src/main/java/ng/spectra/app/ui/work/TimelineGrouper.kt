package ng.spectra.app.ui.work

import ng.spectra.app.data.TimelineEntryDto
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

data class TimelineGroup(val title: String, val entries: List<TimelineEntryDto>)

/**
 * Sorts the timeline into the words he would use: what happened while he was away (the most recent
 * quiet night), what else today, yesterday, and before that. Newest first inside each group; an
 * empty group is left out and nothing is dropped or counted twice.
 */
object TimelineGrouper {
    const val AWAY = "While you were away"
    const val TODAY = "Earlier today"
    const val YESTERDAY = "Yesterday"
    const val BEFORE = "Before that"

    fun group(
        entries: List<TimelineEntryDto>,
        now: Long,
        zone: ZoneId,
        quietStartHour: Int = 22,
        quietEndHour: Int = 7,
    ): List<TimelineGroup> {
        val nowTime = Instant.ofEpochMilli(now).atZone(zone)
        val today = nowTime.toLocalDate()
        // The quiet window that most recently began: this evening's if it is already past the start,
        // otherwise last evening's. It ends the next morning, or now if that is sooner.
        val windowStartDate = if (nowTime.hour >= quietStartHour) today else today.minusDays(1)
        val awayStart = windowStartDate.atTime(quietStartHour, 0).atZone(zone).toInstant().toEpochMilli()
        val awayEnd = minOf(windowStartDate.plusDays(1).atTime(quietEndHour, 0).atZone(zone).toInstant().toEpochMilli(), now)

        fun titleFor(ts: Long): String {
            if (ts in awayStart..awayEnd) return AWAY
            val day: LocalDate = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate()
            return when {
                day == today -> TODAY
                day == today.minusDays(1) -> YESTERDAY
                else -> BEFORE
            }
        }

        val byTitle = entries.sortedByDescending { it.ts }.groupBy { titleFor(it.ts) }
        return listOf(AWAY, TODAY, YESTERDAY, BEFORE).mapNotNull { title -> byTitle[title]?.let { TimelineGroup(title, it) } }
    }
}
