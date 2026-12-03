package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PhoneNoticeApiTest {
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
    fun noticesAskAfterTheLastOneSeen() = runBlocking {
        server.enqueue(
            json(
                """{"items":[{"id":4,"ts":9,"kind":"run","event":"approval_required","runId":12,"urgent":true,"text":"Plan ready"},
                {"id":5,"ts":10,"kind":"morning_brief","event":null,"runId":null,"urgent":false,"text":"Good morning"}],"latestId":5}""",
            ),
        )
        val notices = api.notices(session(), after = 3).value()
        val request = server.takeRequest()
        assertEquals("/api/app/notices?after=3", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals(5L, notices.latestId)
        assertEquals(12L, notices.items[0].runId)
        assertTrue(notices.items[0].urgent)
        assertEquals("morning_brief", notices.items[1].kind)
    }

    @Test
    fun pendingPhoneRequestsKeepTheirArgumentsAsAnObject() = runBlocking {
        server.enqueue(json("""{"items":[{"id":3,"capability":"contacts","args":{"query":"Ada"},"createdAt":7}]}"""))
        val requests = api.phoneRequests(session()).value()
        assertEquals("/api/app/phone/requests", server.takeRequest().path)
        assertEquals("contacts", requests.single().capability)
        assertEquals(JsonPrimitive("Ada"), requests.single().args["query"])
    }

    @Test
    fun answeringSendsTheResultAndDenyingSendsNone() = runBlocking {
        server.enqueue(json("""{"ok":true}"""))
        server.enqueue(json("""{"ok":true}"""))
        val result = JsonObject(mapOf("events" to JsonArray(emptyList())))
        api.answerPhone(session(), 3, answered = true, result = result).value()
        api.answerPhone(session(), 4, answered = false, result = result).value()
        val answered = server.takeRequest()
        assertEquals("POST", answered.method)
        assertEquals("/api/app/phone/requests/3/answer", answered.path)
        assertEquals("""{"status":"answered","result":{"events":[]}}""", answered.body.readUtf8())
        val denied = server.takeRequest()
        assertEquals("/api/app/phone/requests/4/answer", denied.path)
        assertEquals("""{"status":"denied"}""", denied.body.readUtf8())
    }

    @Test
    fun aClosedRequestIsARejectionNotACrash() = runBlocking {
        server.enqueue(json("""{"error":{"code":"ALREADY_CLOSED","message":"That request is closed."}}""", 409))
        val failed = api.answerPhone(session(), 3, answered = false, result = null) as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("ALREADY_CLOSED", failed.code)
    }
}
