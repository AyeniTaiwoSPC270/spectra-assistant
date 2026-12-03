package ng.spectra.app.link

import kotlinx.coroutines.runBlocking
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.NoticeDto
import ng.spectra.app.data.NoticeGateway
import ng.spectra.app.data.NoticesResponse
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NoticeProcessorTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    /** A feed with a fixed list of notices that answers "what came after N" the way the server does. */
    private class FakeFeed(var all: List<NoticeDto>, val pageSize: Int = 50) : NoticeGateway {
        val asked = mutableListOf<Long>()
        var failure: ApiResult.Failed? = null

        override suspend fun notices(session: Session, after: Long): ApiResult<NoticesResponse> {
            asked += after
            failure?.let { return it }
            return ApiResult.Ok(NoticesResponse(all.filter { it.id > after }.take(pageSize), all.maxOfOrNull { it.id } ?: 0))
        }
    }

    private class Shown : NoticeSink {
        val plans = mutableListOf<NotifyPlan>()
        override fun show(plan: NotifyPlan) {
            plans += plan
        }
    }

    private fun n(id: Long, kind: String = "morning_brief", event: String? = null, urgent: Boolean = false) = NoticeDto(id, id, kind, event, null, urgent, "Notice $id")

    private fun json(id: Long, kind: String = "morning_brief") =
        """{"type":"notice","id":$id,"ts":$id,"kind":"$kind","event":null,"runId":null,"urgent":false,"text":"Notice $id"}"""

    @Test
    fun aFreshlyPairedPhoneStartsFromNowAndShowsNoHistory() = runBlocking {
        val feed = FakeFeed(listOf(n(1), n(2), n(3)))
        val prefs = InMemoryPreferences()
        val shown = Shown()
        assertTrue(NoticeProcessor(feed, prefs, shown).catchUp(session))
        assertEquals(3L, prefs.lastNoticeId)
        assertTrue(shown.plans.isEmpty())
    }

    @Test
    fun catchingUpShowsWhatCameAfterTheLastOneInOrderAndRemembersTheNewest() = runBlocking {
        val feed = FakeFeed(listOf(n(1), n(2), n(3), n(4)))
        val prefs = InMemoryPreferences().apply { lastNoticeId = 2 }
        val shown = Shown()
        assertTrue(NoticeProcessor(feed, prefs, shown).catchUp(session))
        assertEquals(listOf(3L, 4L), shown.plans.map { it.noticeId })
        assertEquals(4L, prefs.lastNoticeId)
    }

    @Test
    fun noticesThePlannerSkipsStillMoveTheMarkerOn() = runBlocking {
        val feed = FakeFeed(listOf(n(3, "run", "progress"), n(4, "run", "started")))
        val prefs = InMemoryPreferences().apply { lastNoticeId = 2 }
        val shown = Shown()
        NoticeProcessor(feed, prefs, shown).catchUp(session)
        assertTrue(shown.plans.isEmpty())
        assertEquals(4L, prefs.lastNoticeId)
    }

    @Test
    fun catchingUpPagesUntilThereIsNothingMore() = runBlocking {
        val feed = FakeFeed((1L..7L).map { n(it) }, pageSize = 3)
        val prefs = InMemoryPreferences().apply { lastNoticeId = 1 }
        val shown = Shown()
        NoticeProcessor(feed, prefs, shown).catchUp(session)
        assertEquals((2L..7L).toList(), shown.plans.map { it.noticeId })
        assertEquals(listOf(1L, 4L, 7L), feed.asked)
    }

    @Test
    fun aLiveEventIsShownOnceAndNeverAgainByCatchUp() = runBlocking {
        val feed = FakeFeed(listOf(n(5)))
        val prefs = InMemoryPreferences().apply { lastNoticeId = 4 }
        val shown = Shown()
        val processor = NoticeProcessor(feed, prefs, shown)
        processor.onEvent(ServerEvent("notice", json(5)))
        processor.catchUp(session)
        assertEquals(listOf(5L), shown.plans.map { it.noticeId })
    }

    @Test
    fun anOldOrRepeatedEventIsIgnored() = runBlocking {
        val prefs = InMemoryPreferences().apply { lastNoticeId = 9 }
        val shown = Shown()
        val processor = NoticeProcessor(FakeFeed(emptyList()), prefs, shown)
        processor.onEvent(ServerEvent("notice", json(9)))
        processor.onEvent(ServerEvent("notice", json(3)))
        assertTrue(shown.plans.isEmpty())
        assertEquals(9L, prefs.lastNoticeId)
    }

    @Test
    fun otherEventsAndBrokenJsonAreIgnored() = runBlocking {
        val prefs = InMemoryPreferences().apply { lastNoticeId = 1 }
        val shown = Shown()
        val processor = NoticeProcessor(FakeFeed(emptyList()), prefs, shown)
        processor.onEvent(ServerEvent("run", json(5)))
        processor.onEvent(ServerEvent("notice", "not json"))
        processor.onEvent(ServerEvent("notice", """{"type":"notice"}"""))
        assertTrue(shown.plans.isEmpty())
        assertEquals(1L, prefs.lastNoticeId)
    }

    @Test
    fun aRevokedTokenIsReportedAndATemporaryFailureIsNot() = runBlocking {
        val feed = FakeFeed(listOf(n(1))).apply { failure = ApiResult.Failed(FailureKind.Unauthorized, "no") }
        val prefs = InMemoryPreferences().apply { lastNoticeId = 0 }
        assertFalse(NoticeProcessor(feed, prefs, Shown()).catchUp(session))
        feed.failure = ApiResult.Failed(FailureKind.Unreachable, "x")
        assertTrue(NoticeProcessor(feed, prefs, Shown()).catchUp(session))
        prefs.lastNoticeId = 1
        assertTrue("a later catch-up also tolerates a temporary failure", NoticeProcessor(feed, prefs, Shown()).catchUp(session))
        feed.failure = ApiResult.Failed(FailureKind.Unauthorized, "no")
        assertFalse(NoticeProcessor(feed, prefs, Shown()).catchUp(session))
    }

    @Test
    fun aFeedThatMovesNothingDoesNotLoopForEver() = runBlocking {
        val stuck = object : NoticeGateway {
            var calls = 0
            override suspend fun notices(session: Session, after: Long): ApiResult<NoticesResponse> {
                calls += 1
                return ApiResult.Ok(NoticesResponse(listOf(n(1)), 1))
            }
        }
        val prefs = InMemoryPreferences().apply { lastNoticeId = 5 }
        assertTrue(NoticeProcessor(stuck, prefs, Shown()).catchUp(session))
        assertEquals(1, stuck.calls)
    }
}
