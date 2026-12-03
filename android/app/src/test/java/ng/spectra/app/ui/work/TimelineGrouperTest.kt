package ng.spectra.app.ui.work

import ng.spectra.app.data.TimelineEntryDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

class TimelineGrouperTest {
    private val zone = ZoneId.of("Africa/Lagos")

    private fun at(day: Int, hour: Int, minute: Int = 0) =
        LocalDateTime.of(2026, 12, day, hour, minute).atZone(zone).toInstant().toEpochMilli()

    private fun entry(id: String, ts: Long) = TimelineEntryDto(type = "notice", id = id, ts = ts, text = id)

    @Test
    fun theNightJustGoneIsWhileYouWereAwayAndTheRestOfTodayFollows() {
        val now = at(3, 8)
        val groups = TimelineGrouper.group(
            listOf(entry("late", at(2, 23, 30)), entry("small hours", at(3, 2, 10)), entry("morning", at(3, 7, 30)), entry("yesterday", at(2, 9))),
            now,
            zone,
        )
        assertEquals(listOf("While you were away", "Earlier today", "Yesterday"), groups.map { it.title })
        assertEquals(listOf("small hours", "late"), groups[0].entries.map { it.id })
        assertEquals(listOf("morning"), groups[1].entries.map { it.id })
        assertEquals(listOf("yesterday"), groups[2].entries.map { it.id })
    }

    @Test
    fun lateInTheEveningTheNightBeginsAtTheQuietHour() {
        val now = at(3, 23)
        val groups = TimelineGrouper.group(listOf(entry("evening", at(3, 21)), entry("quiet", at(3, 22, 30))), now, zone)
        assertEquals(listOf("While you were away", "Earlier today"), groups.map { it.title })
        assertEquals(listOf("quiet"), groups[0].entries.map { it.id })
        assertEquals(listOf("evening"), groups[1].entries.map { it.id })
    }

    @Test
    fun olderThingsFallIntoBeforeThatAndEmptyGroupsAreLeftOut() {
        val groups = TimelineGrouper.group(listOf(entry("old", at(1, 12))), at(3, 12), zone)
        assertEquals(listOf("Before that"), groups.map { it.title })
        assertTrue(TimelineGrouper.group(emptyList(), at(3, 12), zone).isEmpty())
    }

    @Test
    fun nothingIsLostOrCountedTwice() {
        val entries = (0 until 40).map { entry("e$it", at(1, 0) + it * 3_600_000L) }
        val groups = TimelineGrouper.group(entries, at(3, 12), zone)
        assertEquals(entries.size, groups.sumOf { it.entries.size })
        assertEquals(entries.map { it.id }.toSet(), groups.flatMap { it.entries }.map { it.id }.toSet())
        groups.forEach { group -> assertEquals(group.entries.sortedByDescending { it.ts }, group.entries) }
    }
}
