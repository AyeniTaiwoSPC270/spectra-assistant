package ng.spectra.app.ui.chats

import ng.spectra.app.data.ChatSummaryDto
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class ChatHistoryTest {
    private val zone = ZoneId.of("Africa/Lagos")
    private val now = ZonedDateTime.of(2026, 12, 13, 15, 0, 0, 0, zone).toInstant().toEpochMilli()

    private fun daysAgo(days: Long, hour: Int = 10) =
        ZonedDateTime.of(2026, 12, 13, hour, 0, 0, 0, zone).minusDays(days).toInstant().toEpochMilli()

    private fun chat(id: String, at: Long, pinned: Boolean = false, main: Boolean = false) =
        ChatSummaryDto(id = id, title = "chat $id", pinned = pinned, main = main, updatedAt = at)

    @Test
    fun mainComesFirstWithNoHeadingThenPinnedThenByHowLongAgo() {
        val items = listOf(
            chat("general", daysAgo(0), pinned = true, main = true),
            chat("5", daysAgo(30), pinned = true),
            chat("4", daysAgo(0, hour = 1)),
            chat("3", daysAgo(1, hour = 23)),
            chat("2", daysAgo(6)),
            chat("1", daysAgo(7)),
        )
        val sections = ChatHistory.sections(items, now, zone)
        assertEquals(
            listOf(null, ChatHistory.Pinned, ChatHistory.Today, ChatHistory.Yesterday, ChatHistory.LastWeek, ChatHistory.Earlier),
            sections.map { it.title },
        )
        assertEquals(listOf("general"), sections[0].rows.map { it.id })
        assertEquals(listOf("5"), sections[1].rows.map { it.id })
        assertEquals(listOf("4"), sections[2].rows.map { it.id })
        assertEquals(listOf("3"), sections[3].rows.map { it.id })
        assertEquals(listOf("2"), sections[4].rows.map { it.id })
        assertEquals(listOf("1"), sections[5].rows.map { it.id })
    }

    @Test
    fun aDayIsTheCalendarDayInTheOwnersZoneNotTwentyFourHours() {
        // 23:30 last night is "Yesterday" at 00:10 this morning, although it was only 40 minutes ago.
        val justAfterMidnight = ZonedDateTime.of(2026, 12, 13, 0, 10, 0, 0, zone).toInstant().toEpochMilli()
        val lastNight = ZonedDateTime.of(2026, 12, 12, 23, 30, 0, 0, zone).toInstant().toEpochMilli()
        val sections = ChatHistory.sections(listOf(chat("1", lastNight)), justAfterMidnight, zone)
        assertEquals(listOf(ChatHistory.Yesterday), sections.map { it.title })
    }

    @Test
    fun emptySectionsAreLeftOutAndNothingGivesNothing() {
        assertEquals(emptyList<HistorySection>(), ChatHistory.sections(emptyList(), now, zone))
        val onlyToday = ChatHistory.sections(listOf(chat("1", daysAgo(0))), now, zone)
        assertEquals(listOf(ChatHistory.Today), onlyToday.map { it.title })
    }

    @Test
    fun aSearchIsOneFlatListInTheServersOrder() {
        val items = listOf(chat("2", daysAgo(40), pinned = true), chat("1", daysAgo(0)))
        val sections = ChatHistory.sections(items, now, zone, searching = true)
        assertEquals(1, sections.size)
        assertEquals(null, sections[0].title)
        assertEquals(listOf("2", "1"), sections[0].rows.map { it.id })
    }

    @Test
    fun theGreetingFollowsTheHourAndUsesTheNameOnlyWhenAllowed() {
        assertEquals("Good morning, Taiwo", ChatHistory.greeting(8, "Taiwo", true))
        assertEquals("Good afternoon, Taiwo", ChatHistory.greeting(13, "Taiwo", true))
        assertEquals("Good evening, Taiwo", ChatHistory.greeting(19, "Taiwo", true))
        assertEquals("Hello, Taiwo", ChatHistory.greeting(2, "Taiwo", true))
        assertEquals("Good morning", ChatHistory.greeting(8, "Taiwo", false))
        assertEquals("Good morning", ChatHistory.greeting(8, "   ", true))
        assertEquals("Good morning, Taiwo", ChatHistory.greeting(8, "  Taiwo ", true))
    }

    @Test
    fun theFirstNameIsWhatIsBeforeTheFirstSpace() {
        assertEquals("Ayeni", ChatHistory.firstName("Ayeni Taiwo"))
        assertEquals("Taiwo", ChatHistory.firstName(" Taiwo "))
        assertEquals("", ChatHistory.firstName(""))
    }
}
