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

class ChannelApiTest {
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

    @Test
    fun messagesAskForTheNewestPageAndParseAuthors() = runBlocking {
        server.enqueue(json("""{"items":[{"id":11,"role":"user","agent":null,"text":"hi","ts":1},{"id":12,"role":"agent","agent":"scout","text":"Found four.","ts":2}],"hasMore":false}"""))
        val page = (api.messages(session(), "7", limit = 20) as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("/api/app/channels/7/messages?limit=20", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals(listOf(11L, 12L), page.items.map { it.id })
        assertNull(page.items[0].agent)
        assertEquals("scout", page.items[1].agent)
    }

    @Test
    fun messagesCanAskForWhatIsNewOrWhatIsOlder() = runBlocking {
        repeat(2) { server.enqueue(json("""{"items":[],"hasMore":false}""")) }
        api.messages(session(), "general", afterId = 5, limit = 50)
        api.messages(session(), "general", beforeId = 9, limit = 10)
        assertEquals("/api/app/channels/general/messages?limit=50&afterId=5", server.takeRequest().path)
        assertEquals("/api/app/channels/general/messages?limit=10&beforeId=9", server.takeRequest().path)
    }

    @Test
    fun sendPostsTheTextAndReadsTheAcknowledgement() = runBlocking {
        server.enqueue(json("""{"accepted":true,"messageId":7}""", 202))
        val ack = (api.send(session(), "general", "hello there") as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/channels/general/messages", request.path)
        assertEquals("""{"text":"hello there"}""", request.body.readUtf8())
        assertEquals(7L, ack.messageId)
    }

    @Test
    fun aRefusedSendCarriesTheServersCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"NO_CHANNEL","message":"That channel does not exist."}}""", 404))
        val failed = api.send(session(), "99", "hi") as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("NO_CHANNEL", failed.code)
    }

    @Test
    fun createChannelSendsTheNameAndTheTeammate() = runBlocking {
        server.enqueue(json("""{"id":1,"name":"jobs","agent":"scout"}""", 201))
        val made = (api.createChannel(session(), "jobs", "scout") as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("/api/app/channels", request.path)
        assertEquals("""{"name":"jobs","agent":"scout"}""", request.body.readUtf8())
        assertEquals(ChannelCreated(1, "jobs", "scout"), made)
    }

    @Test
    fun createChannelWithoutATeammateLeavesItOut() = runBlocking {
        server.enqueue(json("""{"id":2,"name":"errands","agent":null}""", 201))
        api.createChannel(session(), "errands", null)
        assertEquals("""{"name":"errands"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun aTakenNameComesBackAsARejectionWithItsCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"NAME_TAKEN","message":"#jobs already exists."}}""", 400))
        val failed = api.createChannel(session(), "jobs", null) as ApiResult.Failed
        assertEquals("NAME_TAKEN", failed.code)
        assertEquals("#jobs already exists.", failed.message)
    }

    @Test
    fun markReadPostsTheMarker() = runBlocking {
        server.enqueue(json("""{"ok":true}"""))
        assertTrue(api.markRead(session(), "7", 12) is ApiResult.Ok)
        val request = server.takeRequest()
        assertEquals("/api/app/channels/7/read", request.path)
        assertEquals("""{"through":12}""", request.body.readUtf8())
    }

    @Test
    fun teammatesAreReadFromTheAgentsListIgnoringExtraFields() = runBlocking {
        server.enqueue(json("""{"items":[{"name":"scout","role":"Finds things on the web.","tools":["web"],"createdAt":5}]}"""))
        val list = (api.teammates(session()) as ApiResult.Ok).value
        assertEquals("/api/agents", server.takeRequest().path)
        assertEquals(listOf(AgentDto("scout", "Finds things on the web.")), list)
    }

    @Test
    fun aRevokedTokenIsUnauthorizedOnEveryCall() = runBlocking {
        repeat(5) { server.enqueue(json("""{"error":{"code":"UNAUTHORIZED","message":"no"}}""", 401)) }
        val results = listOf(
            api.messages(session(), "general"), api.send(session(), "general", "x"), api.createChannel(session(), "jobs", null),
            api.markRead(session(), "general", 1), api.teammates(session()),
        )
        for (result in results) assertEquals(FailureKind.Unauthorized, (result as ApiResult.Failed).kind)
    }
}
