package ng.spectra.app.link

import ng.spectra.app.data.NoticeDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationPlannerTest {
    private fun notice(kind: String, event: String? = null, urgent: Boolean = false, text: String = "Something happened", runId: Long? = 12, id: Long = 5) =
        NoticeDto(id, 1, kind, event, runId, urgent, text)

    private fun plan(notice: NoticeDto) = NotificationPlanner.plan(notice)!!

    @Test
    fun aPlanWaitingForAGoAheadOffersGoAheadAndOpen() {
        val plan = plan(notice("plan", "approval_required", urgent = true, text = "Plan ready for \"Trip\": a short trip"))
        assertEquals(NotifyChannel.Needs, plan.channel)
        assertEquals("Plan ready", plan.title)
        assertEquals(listOf(NotifyAction.GoAhead, NotifyAction.Open), plan.actions)
        assertEquals(12L, plan.runId)
        assertEquals(5L, plan.noticeId)
    }

    @Test
    fun anApprovalNeededOffersApproveAndReject() {
        val plan = plan(notice("run", "approval_required", urgent = true))
        assertEquals(NotifyChannel.Needs, plan.channel)
        assertEquals("Needs you", plan.title)
        assertEquals(listOf(NotifyAction.Approve, NotifyAction.Reject), plan.actions)
    }

    @Test
    fun aFinishedTaskIsAQuietUpdate() {
        val plan = plan(notice("run", "finished"))
        assertEquals(NotifyChannel.Updates, plan.channel)
        assertEquals("Done", plan.title)
        assertEquals(listOf(NotifyAction.Open), plan.actions)
    }

    @Test
    fun aTaskThatIsStuckOrPausedNeedsHim() {
        assertEquals("Stuck", plan(notice("run", "failed", urgent = true)).title)
        assertEquals(NotifyChannel.Needs, plan(notice("run", "failed", urgent = true)).channel)
        assertEquals("Paused", plan(notice("run", "budget", urgent = true)).title)
    }

    @Test
    fun theMorningBriefIsItsOwnKind() {
        val plan = plan(notice("morning_brief", runId = null))
        assertEquals(NotifyChannel.Briefings, plan.channel)
        assertEquals("Good morning", plan.title)
        assertNull(plan.runId)
    }

    @Test
    fun startedAndProgressNoticesAreNotWorthABuzz() {
        assertNull(NotificationPlanner.plan(notice("run", "started")))
        assertNull(NotificationPlanner.plan(notice("run", "progress")))
        assertNull(NotificationPlanner.plan(notice("run", "something_else")))
    }

    @Test
    fun anOtherwiseUnknownKindFollowsItsUrgency() {
        assertEquals(NotifyChannel.Needs, plan(notice("watcher", urgent = true)).channel)
        assertEquals(NotifyChannel.Updates, plan(notice("watcher", urgent = false)).channel)
        assertEquals("Self review", plan(notice("self_review")).title)
    }

    @Test
    fun anUnknownUrgentRunEventStillNeedsHim() {
        assertEquals(NotifyChannel.Needs, plan(notice("run", "mystery", urgent = true)).channel)
    }

    @Test
    fun longTextIsClippedAndEmptyTextIsNothing() {
        val plan = plan(notice("morning_brief", text = "word ".repeat(200)))
        assertTrue(plan.text.length <= 240)
        assertTrue(plan.text.endsWith("…"))
        assertNull(NotificationPlanner.plan(notice("morning_brief", text = "   ")))
    }

    @Test
    fun noPlanEverCarriesMoreThanTwoButtons() {
        val kinds = listOf(notice("plan"), notice("run", "approval_required"), notice("run", "finished"), notice("morning_brief"), notice("watcher"))
        assertTrue(kinds.all { plan(it).actions.size <= 2 })
    }
}
