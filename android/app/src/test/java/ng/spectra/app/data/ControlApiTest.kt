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

class ControlApiTest {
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
    fun theRulesParseWithTheirLocksAndTheScopeLine() = runBlocking {
        server.enqueue(
            json(
                """{"classes":[{"id":"send_message","label":"Send a message","mode":"ask","locked":false,"canFree":true,"note":null},
                {"id":"payment","label":"Pay for something","mode":"handoff","locked":true,"canFree":false,"note":"She never pays."}],
                "scope":"Rules apply to tasks and routines."}""",
            ),
        )
        val rules = api.rules(session()).value()
        val request = server.takeRequest()
        assertEquals("/api/app/rules", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals(listOf("send_message", "payment"), rules.classes.map { it.id })
        assertTrue(rules.classes[0].canFree)
        assertFalse(rules.classes[1].canFree)
        assertTrue(rules.classes[1].locked)
        assertNull(rules.classes[0].note)
        assertEquals("Rules apply to tasks and routines.", rules.scope)
    }

    @Test
    fun settingARuleIsAPutWithJustTheMode() = runBlocking {
        server.enqueue(json("""{"id":"send_message","mode":"free"}"""))
        api.setRule(session(), "send_message", "free").value()
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals("/api/app/rules/send_message", request.path)
        assertEquals("""{"mode":"free"}""", request.body.readUtf8())
    }

    @Test
    fun aLockedRuleComesBackAsARefusalWithTheServersWordsAndCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"LOCKED_CLASS","message":"That one can never be made looser. It stays as it is."}}""", 409))
        val result = api.setRule(session(), "shell_command", "free") as ApiResult.Failed
        assertEquals(FailureKind.Rejected, result.kind)
        assertEquals("LOCKED_CLASS", result.code)
        assertEquals("That one can never be made looser. It stays as it is.", result.message)
    }

    @Test
    fun appsParseAndAColonInAnIdTravelsAsOneEncodedSegment() = runBlocking {
        server.enqueue(json("""{"items":[{"id":"mail","label":"Mail","connected":true,"via":"env","ceiling":"act","provider":null,"tokenEntry":false},{"id":"notion","label":"Notion","connected":false,"via":"connection","ceiling":"read","provider":"notion","tokenEntry":true}]}"""))
        val apps = api.apps(session()).value()
        assertEquals("/api/app/apps", server.takeRequest().path)
        assertEquals("env", apps.items[0].via)
        assertEquals("read", apps.items[1].ceiling)
        assertTrue(apps.items[1].tokenEntry)

        server.enqueue(json("""{"id":"mcp:files","ceiling":"read"}"""))
        api.setCeiling(session(), "mcp:files", "read").value()
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals("/api/app/apps/mcp%3Afiles/ceiling", request.path)
        assertEquals("""{"ceiling":"read"}""", request.body.readUtf8())
    }

    @Test
    fun aTokenGoesInWithAPutAndAConnectionComesOutWithADelete() = runBlocking {
        server.enqueue(json("""{"ok":true}"""))
        api.saveToken(session(), "notion", "secret-token-123").value()
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("/api/connections/notion", put.path)
        assertEquals("""{"token":"secret-token-123"}""", put.body.readUtf8())

        server.enqueue(json("""{"ok":true}"""))
        api.removeConnection(session(), "notion").value()
        val delete = server.takeRequest()
        assertEquals("DELETE", delete.method)
        assertEquals("/api/connections/notion", delete.path)
    }

    @Test
    fun pausingAndResumingSendTheSwitchAndReadTheAnswer() = runBlocking {
        server.enqueue(json("""{"paused":false,"since":null}"""))
        val state = api.pause(session()).value()
        assertEquals("/api/app/pause", server.takeRequest().path)
        assertFalse(state.paused)
        assertNull(state.since)

        server.enqueue(json("""{"paused":true,"runsChanged":2}"""))
        val on = api.setPaused(session(), true).value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("""{"paused":true}""", request.body.readUtf8())
        assertTrue(on.paused)
        assertEquals(2, on.runsChanged)
    }

    @Test
    fun aResetPreviewAsksForALevelAndAResetAlwaysSendsTheConfirmation() = runBlocking {
        server.enqueue(json("""{"level":"everything","counts":{"memories":3,"lessons":1,"profile":2,"routines":1,"watchers":0,"grants":0,"rules":2,"ceilings":1,"feed":4}}"""))
        val preview = api.resetPreview(session(), "everything").value()
        assertEquals("/api/app/reset/preview?level=everything", server.takeRequest().path)
        assertEquals(3, preview.counts.memories)
        assertEquals(4, preview.counts.feed)

        server.enqueue(json("""{"level":"memory","deleted":{"memories":3,"lessons":1}}"""))
        val done = api.reset(session(), "memory").value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/reset", request.path)
        assertEquals("""{"level":"memory","confirm":true}""", request.body.readUtf8())
        assertEquals(3, done.deleted.memories)
        assertEquals("counts the server leaves out read as zero", 0, done.deleted.profile)
    }

    @Test
    fun theActivityListPagesByTheLastIdSeen() = runBlocking {
        server.enqueue(json("""{"items":[{"id":12,"ts":1800000000000,"kind":"approved","text":"You said yes to: send a message."}],"hasMore":true}"""))
        val first = api.activity(session()).value()
        assertEquals("/api/app/activity", server.takeRequest().path)
        assertEquals("approved", first.items.single().kind)
        assertTrue(first.hasMore)

        server.enqueue(json("""{"items":[],"hasMore":false}"""))
        api.activity(session(), 12).value()
        assertEquals("/api/app/activity?before=12", server.takeRequest().path)
    }

    @Test
    fun aRevokedTokenIsUnauthorizedAndAnUnreachableServerSaysSo() = runBlocking {
        server.enqueue(json("""{"error":{"code":"UNAUTHORIZED","message":"This phone is no longer paired."}}""", 401))
        assertEquals(FailureKind.Unauthorized, (api.rules(session()) as ApiResult.Failed).kind)
        server.shutdown()
        assertEquals(FailureKind.Unreachable, (api.apps(session()) as ApiResult.Failed).kind)
    }

    @Test
    fun homeSaysWhetherSheIsPausedAndOldAnswersStillParse() {
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        val withFlag = json.decodeFromString(
            HomeResponse.serializer(),
            """{"generatedAt":1,"spectra":{"state":"idle"},"paused":true,"today":{"needsYou":0,"running":0,"done":0},"channels":[]}""",
        )
        assertTrue(withFlag.paused)
        val without = json.decodeFromString(
            HomeResponse.serializer(),
            """{"generatedAt":1,"spectra":{"state":"idle"},"today":{"needsYou":0,"running":0,"done":0},"channels":[]}""",
        )
        assertFalse(without.paused)
    }
}
