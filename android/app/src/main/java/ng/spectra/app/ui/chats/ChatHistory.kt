package ng.spectra.app.ui.chats

import ng.spectra.app.data.ChatSummaryDto
import java.time.Instant
import java.time.ZoneId

/** A heading (null for none) and the chats under it, in the order the server gave them. */
data class HistorySection(val title: String?, val rows: List<ChatSummaryDto>)

/** How the drawer lays out Recents, and what the opening screen says. No Android in here, so it can be tested on its own. */
object ChatHistory {
    const val Pinned = "Pinned"
    const val Today = "Today"
    const val Yesterday = "Yesterday"
    const val LastWeek = "Previous 7 days"
    const val Earlier = "Earlier"

    /**
     * Main first with no heading, then Pinned, then by how long ago each chat was last touched. A search result
     * is a flat list: the person asked for matches, not for a calendar.
     */
    fun sections(items: List<ChatSummaryDto>, now: Long, zone: ZoneId = ZoneId.systemDefault(), searching: Boolean = false): List<HistorySection> {
        if (items.isEmpty()) return emptyList()
        if (searching) return listOf(HistorySection(null, items))
        val out = mutableListOf<HistorySection>()
        items.filter { it.main }.takeIf { it.isNotEmpty() }?.let { out += HistorySection(null, it) }
        items.filter { it.pinned && !it.main }.takeIf { it.isNotEmpty() }?.let { out += HistorySection(Pinned, it) }
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val buckets = linkedMapOf(Today to mutableListOf<ChatSummaryDto>(), Yesterday to mutableListOf(), LastWeek to mutableListOf(), Earlier to mutableListOf())
        for (row in items.filter { !it.pinned && !it.main }) {
            val days = java.time.temporal.ChronoUnit.DAYS.between(Instant.ofEpochMilli(row.updatedAt).atZone(zone).toLocalDate(), today)
            val key = when {
                days <= 0 -> Today
                days == 1L -> Yesterday
                days < 7 -> LastWeek
                else -> Earlier
            }
            buckets.getValue(key) += row
        }
        buckets.forEach { (title, rows) -> if (rows.isNotEmpty()) out += HistorySection(title, rows) }
        return out
    }

    /** "Good morning, Taiwo", or just "Good morning" when there is no name or the owner turned names off. */
    fun greeting(hour: Int, name: String, personal: Boolean): String {
        val base = when (hour) {
            in 5..11 -> "Good morning"
            in 12..16 -> "Good afternoon"
            in 17..21 -> "Good evening"
            else -> "Hello"
        }
        val who = name.trim()
        return if (personal && who.isNotEmpty()) "$base, $who" else base
    }

    /** The first name only for a greeting; a full name in a heading is a lot. */
    fun firstName(full: String): String = full.trim().substringBefore(' ')
}
