package ng.spectra.app.data

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class SpectraApiTest {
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
    fun pairingSendsTheCodeAndNameAndReturnsTheToken() = runBlocking {
        server.enqueue(json("""{"ok":true,"token":"spd_${"b".repeat(64)}","deviceId":3,"name":"Pixel 8"}"""))
        val result = api.pair(base, "K7QF-93MZ", "Pixel 8") as ApiResult.Ok
        assertEquals("spd_" + "b".repeat(64), result.value.token)
        assertEquals(3, result.value.deviceId)
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/pair", request.path)
        assertEquals("""{"code":"K7QF-93MZ","name":"Pixel 8"}""", request.body.readUtf8())
        assertNull(request.getHeader("Authorization"))
    }

    @Test
    fun aWrongCodeIsRejectedWithTheServersWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"BAD_CODE","message":"That code is wrong or has expired. Type /pair for a new one."}}""", 401))
        val failed = api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("BAD_CODE", failed.code)
        assertTrue(failed.message.contains("/pair"))
    }

    @Test
    fun tooManyTriesIsLocked() = runBlocking {
        server.enqueue(json("""{"error":{"code":"PAIRING_LOCKED","message":"Pairing is locked."}}""", 429))
        assertEquals(FailureKind.Locked, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun aServerThatIsNotThereIsUnreachable() = runBlocking {
        server.shutdown()
        assertEquals(FailureKind.Unreachable, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun somethingThatIsNotSpectraIsMalformed() = runBlocking {
        server.enqueue(MockResponse().setBody("<html>hello</html>"))
        assertEquals(FailureKind.Malformed, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun homeIsReadWithTheBearerTokenAndParsed() = runBlocking {
        server.enqueue(json(javaClass.getResource("/home-sample.json")!!.readText()))
        val home = (api.home(session()) as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("/api/app/home", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals("needs", home.spectra.state)
        assertEquals(2, home.today.needsYou)
        assertEquals(1, home.today.running)
        assertEquals(2, home.today.done)
        assertEquals(listOf("general", "1"), home.channels.map { it.id })
        assertNull(home.channels[0].agent)
        assertEquals("needs", home.channels[0].badge?.kind)
        assertEquals("scout", home.channels[1].agent?.name)
        assertEquals("done", home.channels[1].state)
        assertEquals("count", home.channels[1].badge?.kind)
    }

    @Test
    fun aRevokedTokenIsUnauthorized() = runBlocking {
        server.enqueue(json("""{"error":{"code":"UNAUTHORIZED","message":"This phone is no longer paired."}}""", 401))
        assertEquals(FailureKind.Unauthorized, (api.home(session()) as ApiResult.Failed).kind)
    }

    @Test
    fun aServerErrorIsAServerFailure() = runBlocking {
        server.enqueue(json("""{"error":{"code":"INTERNAL","message":"Oops"}}""", 500))
        assertEquals(FailureKind.Server, (api.home(session()) as ApiResult.Failed).kind)
    }

    @Test
    fun liveEventsArriveInOrderWithTheirNames() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "text/event-stream")
                .setBody("event: ready\ndata: {\"type\":\"ready\"}\n\nevent: notice\ndata: {\"type\":\"notice\",\"text\":\"Done: your report\"}\n\n"),
        )
        val events = api.events(session()).take(2).toList()
        assertEquals(listOf("ready", "notice"), events.map { it.type })
        assertTrue(events[1].data.contains("Done: your report"))
        val request = server.takeRequest()
        assertEquals("/api/events", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals("text/event-stream", request.getHeader("Accept"))
    }

    @Test
    fun aRevokedTokenEndsTheEventStreamWithAnUnauthorizedError() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(401))
        try {
            api.events(session()).first()
            fail("the stream should have failed")
        } catch (expected: UnauthorizedException) {
            // This is what tells the app to send him back to pairing.
        }
    }
}
