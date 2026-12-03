package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class WorkApiTest {
    private lateinit var server: MockWebServer
    private lateinit var base: String
    private val api = SpectraApi(OkHttpClient())
    private val token = "spd_" + "a".repeat(64)

    @Before
    fun start() {
        server = MockWebServer().also { it.start() }
        base = server.url("/").toString().trimEnd('/')
    }

    @After
    fun stop() {
        runCatching { server.shutdown() }
    }

    private fun session() = Session(base, token, "Test phone")
    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    private fun <T> ApiResult<T>.value(): T = (this as ApiResult.Ok).value

    @Test
    fun theTimelineParsesRunsAndNoticesTogether() = runBlocking {
        server.enqueue(
            json(
                """{"generatedAt":10,"since":1,"spend":{"todayUsd":0.012,"runsToday":2},"entries":[
                {"type":"run","id":"run:3","runId":3,"ts":9,"goal":"Sort the invoices","state":"done","stepsDone":2,"stepsTotal":2,"costUsd":0.012,"summary":"Sorted.","failure":null},
                {"type":"notice","id":"notice:5","noticeId":5,"ts":8,"kind":"morning_brief","urgent":false,"text":"Good morning."}]}""",
            ),
        )
        val timeline = api.timeline(session()).value()
        assertEquals("/api/app/timeline", server.takeRequest().path)
        assertEquals(0.012, timeline.spend.todayUsd, 0.0)
        assertEquals(listOf("run", "notice"), timeline.entries.map { it.type })
        assertEquals(3L, timeline.entries[0].runId)
        assertEquals(2, timeline.entries[0].stepsDone)
        assertEquals("morning_brief", timeline.entries[1].kind)
    }

    @Test
    fun theTimelineCanAskForAnEarlierStart() = runBlocking {
        server.enqueue(json("""{"generatedAt":10,"entries":[]}"""))
        api.timeline(session(), since = 5)
        assertEquals("/api/app/timeline?since=5", server.takeRequest().path)
    }

    @Test
    fun runCardsAndApprovalsUnwrapTheirLists() = runBlocking {
        server.enqueue(json("""{"items":[{"id":7,"goal":"Plan the trip","state":"waiting_approval","plan":"Three steps","stepsDone":0,"stepsTotal":3,"current":null,"costUsd":null,"waitingForPlan":true,"updatedAt":4}]}"""))
        server.enqueue(json("""{"items":[{"kind":"plan","id":7,"runId":7,"title":"Plan for: Plan the trip","preview":"1. Search","actionClass":null,"createdAt":4,"expiresAt":null}]}"""))
        val runs = api.runs(session()).value()
        val approvals = api.approvals(session()).value()
        assertEquals("/api/app/runs", server.takeRequest().path)
        assertEquals("/api/app/approvals", server.takeRequest().path)
        assertTrue(runs.single().waitingForPlan)
        assertEquals("plan", approvals.single().kind)
        assertNull(approvals.single().actionClass)
    }

    @Test
    fun aRunInDetailCarriesStepsEventsAndWhatIsWaiting() = runBlocking {
        server.enqueue(
            json(
                """{"run":{"id":7,"goal":"Plan the trip","state":"waiting_approval","plan":"Three steps","planReview":true,"planApproved":false,"revisions":1,"canChange":true,
                "steps":[{"seq":1,"title":"Search","status":"pending","note":null}],"costUsd":null,"budgetUsd":0.5,"failure":null,"result":null,"createdAt":1,"updatedAt":2},
                "events":[{"ts":3,"kind":"planned"}],"actions":[{"id":4,"tool":"post_message","actionClass":"send_message","summary":"post_message to Ada"}]}""",
            ),
        )
        val detail = api.run(session(), 7).value()
        assertEquals("/api/app/runs/7", server.takeRequest().path)
        assertTrue(detail.run.canChange)
        assertEquals("Search", detail.run.steps.single().title)
        assertEquals("planned", detail.events.single().kind)
        assertEquals("send_message", detail.actions.single().actionClass)
    }

    @Test
    fun startingATaskSendsTheGoalAndWhetherToHoldThePlan() = runBlocking {
        server.enqueue(json("""{"id":12}""", 201))
        val started = api.startRun(session(), "Sort the invoices", reviewPlan = true).value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/runs", request.path)
        assertEquals("""{"review_plan":true,"goal":"Sort the invoices"}""", request.body.readUtf8())
        assertEquals(12L, started.id)
    }

    @Test
    fun goingAheadChangingAndStoppingHitTheRightRoutes() = runBlocking {
        repeat(5) { server.enqueue(json("""{"ok":true}""")) }
        api.goAhead(session(), 7).value()
        api.changePlan(session(), 7, "shorter").value()
        api.pause(session(), 7).value()
        api.resume(session(), 7).value()
        api.stop(session(), 7).value()
        val seen = (1..5).map { server.takeRequest() }
        assertEquals(
            listOf("/api/app/runs/7/go", "/api/app/runs/7/change", "/api/runs/7/pause", "/api/runs/7/resume", "/api/runs/7/cancel"),
            seen.map { it.path },
        )
        assertTrue(seen.all { it.method == "POST" && it.getHeader("Authorization") == "Bearer $token" })
        assertEquals("{}", seen[0].body.readUtf8())
        assertEquals("""{"note":"shorter"}""", seen[1].body.readUtf8())
    }

    @Test
    fun decidingRoutesEachKindOfApprovalToItsOwnEndpoint() = runBlocking {
        val plan = ApprovalDto("plan", 9, 9, "Plan", "1. a")
        val action = ApprovalDto("action", 4, 9, "Send a message", "post_message to Ada", "send_message")
        val message = ApprovalDto("message", 2, null, "Send a message", "To Ada: hi", "send_message")
        repeat(6) { server.enqueue(json("""{"ok":true}""")) }
        api.decide(session(), plan, true).value()
        api.decide(session(), plan, false).value()
        api.decide(session(), action, true).value()
        api.decide(session(), action, false).value()
        api.decide(session(), message, true).value()
        api.decide(session(), message, false).value()
        val seen = (1..6).map { server.takeRequest() }
        assertEquals(
            listOf(
                "/api/app/runs/9/go",
                "/api/runs/9/cancel",
                "/api/run-actions/4/approve",
                "/api/run-actions/4/reject",
                "/api/pending-actions/2/approve",
                "/api/pending-actions/2/reject",
            ),
            seen.map { it.path },
        )
        assertTrue(seen.all { it.method == "POST" && it.body.readUtf8() == "{}" })
    }

    @Test
    fun anApprovalOfAnUnknownKindIsRefusedWithoutAnyRequest() = runBlocking {
        val failed = api.decide(session(), ApprovalDto("mystery", 1, null, "?", "?"), true) as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals(0, server.requestCount)
    }

    @Test
    fun aDecisionTheServerRefusesKeepsItsWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"ACTION_UNKNOWN","message":"Goal action was not found."}}""", 404))
        val failed = api.decide(session(), ApprovalDto("action", 4, 9, "t", "p"), true) as ApiResult.Failed
        assertEquals("ACTION_UNKNOWN", failed.code)
        assertEquals("Goal action was not found.", failed.message)
    }
}
