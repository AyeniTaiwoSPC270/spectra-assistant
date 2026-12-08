package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The bodies below are what lib/spectra/api/appCode.js returns, so a change on either side breaks here. */
class CodeApiTest {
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
    fun reposComeWithBranchDirtinessAndTheirLastSession() = runBlocking {
        server.enqueue(
            json(
                """{"items":[{"name":"demo","path":"/work/demo","branch":"main","dirty":true,
                "lastSession":{"id":3,"repo":"demo","mode":"plan","status":"done","verifyState":"unverified","goal":"look","origin":"chat","costUsd":0.1235,"startedAt":10,"updatedAt":20}},
                {"name":"bare","path":"/work/bare","branch":null,"dirty":false,"lastSession":null}]}""",
            ),
        )
        val repos = api.codeRepos(session()).value()
        assertEquals("/api/code/repos", server.takeRequest().path)
        assertEquals(listOf("demo", "bare"), repos.map { it.name })
        assertTrue(repos[0].dirty)
        assertEquals("unverified", repos[0].lastSession?.verifyState)
        assertNull(repos[1].branch)
        assertNull(repos[1].lastSession)
    }

    @Test
    fun aSessionCarriesItsChecklistEventsAndTheApprovalWaitingOnHim() = runBlocking {
        server.enqueue(
            json(
                """{"id":7,"repo":"demo","mode":"manual","status":"active","verifyState":"none","goal":"fix","origin":"app","costUsd":0,
                "startedAt":1,"updatedAt":2,"repoPath":"/work/demo",
                "todos":[{"text":"read","state":"done"}],
                "events":[{"seq":1,"kind":"tool_call","tool":"read_file","verdict":"run","resultCode":null,"diffStat":null,"ts":5}],
                "approvals":[{"id":4,"sessionId":7,"tool":"edit_file","label":"edit a.js","status":"pending","createdAt":6,"expiresAt":99}]}""",
            ),
        )
        val detail = api.codeSession(session(), 7).value()
        assertEquals("/api/code/sessions/7", server.takeRequest().path)
        assertEquals("/work/demo", detail.repoPath)
        assertEquals("done", detail.todos.single().state)
        assertEquals("read_file", detail.events.single().tool)
        assertEquals(4L, detail.approvals.single().id)
    }

    @Test
    fun startingSendsTheRepoGoalAndModeAndReadsTheSessionId() = runBlocking {
        server.enqueue(json("""{"sessionId":12}""", code = 202))
        val started = api.startCode(session(), "demo", "fix it", "plan").value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/code/sessions", request.path)
        assertEquals("""{"repo":"demo","goal":"fix it","mode":"plan"}""", request.body.readUtf8())
        assertEquals(12L, started.sessionId)
    }

    @Test
    fun answeringAnApprovalPostsOnlyTheDecision() = runBlocking {
        server.enqueue(json("""{"ok":true,"allow":true}"""))
        server.enqueue(json("""{"error":{"code":"EXPIRED","message":"That request can no longer be answered."}}""", code = 410))
        assertTrue(api.decideCode(session(), 4, true) is ApiResult.Ok)
        val request = server.takeRequest()
        assertEquals("/api/code/approvals/4", request.path)
        assertEquals("""{"allow":true}""", request.body.readUtf8())
        val gone = api.decideCode(session(), 5, false) as ApiResult.Failed
        assertEquals("EXPIRED", gone.code)
    }

    @Test
    fun aServerWithCodingOffIsAFailureWithItsCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"CODE_OFF","message":"Coding is not running on this server."}}""", code = 503))
        val result = api.codeRepos(session())
        assertFalse(result is ApiResult.Ok)
        assertEquals("CODE_OFF", (result as ApiResult.Failed).code)
    }

    @Test
    fun theDiffArrivesCappedAndCounted() = runBlocking {
        server.enqueue(json("""{"diff":"+a","truncated":true,"files":2,"added":5,"removed":1}"""))
        val diff = api.codeDiff(session(), 7).value()
        assertEquals("/api/code/sessions/7/diff", server.takeRequest().path)
        assertTrue(diff.truncated)
        assertEquals(listOf(2, 5, 1), listOf(diff.files, diff.added, diff.removed))
    }
}
