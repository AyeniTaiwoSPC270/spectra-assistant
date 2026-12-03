package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class VoiceShareApiTest {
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
    fun aRecordingIsSentAsRawBytesWithItsRealType() = runBlocking {
        server.enqueue(json("""{"text":"remind me to call Ada","language":"en","durationSeconds":2.4}"""))
        val audio = byteArrayOf(1, 2, 3, 4, 5)
        val heard = api.transcribe(session(), audio, "audio/mp4").value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/voice/transcribe", request.path)
        assertEquals("audio/mp4", request.getHeader("Content-Type"))
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertArrayEquals(audio, request.body.readByteArray())
        assertEquals("remind me to call Ada", heard.text)
        assertEquals(2.4, heard.durationSeconds!!, 0.0)
    }

    @Test
    fun silenceIsAnEmptyTranscriptNotAFailure() = runBlocking {
        server.enqueue(json("""{"text":"","language":"","durationSeconds":null}"""))
        assertEquals("", api.transcribe(session(), byteArrayOf(1), "audio/wav").value().text)
    }

    @Test
    fun speakingFetchesTheAudioTheServerMade() = runBlocking {
        server.enqueue(json("""{"url":"/api/audio/abc.mp3","durationMs":900}"""))
        server.enqueue(MockResponse().setHeader("Content-Type", "audio/mpeg").setBody(Buffer().write(byteArrayOf(9, 8, 7))))
        val spoken = api.say(session(), "Good morning").value()
        val ask = server.takeRequest()
        assertEquals("POST", ask.method)
        assertEquals("/api/voice", ask.path)
        assertEquals("""{"text":"Good morning"}""", ask.body.readUtf8())
        val fetch = server.takeRequest()
        assertEquals("GET", fetch.method)
        assertEquals("/api/audio/abc.mp3", fetch.path)
        assertEquals("Bearer $token", fetch.getHeader("Authorization"))
        assertEquals("mp3", spoken.extension)
        assertArrayEquals(byteArrayOf(9, 8, 7), spoken.bytes)
    }

    @Test
    fun aVoiceThatIsNotSetUpIsAPlainFailure() = runBlocking {
        server.enqueue(json("""{"error":{"code":"TTS_NOT_CONFIGURED","message":"Set TTS_PROVIDER on this host to give her a voice."}}""", 503))
        val failed = api.say(session(), "hello") as ApiResult.Failed
        assertEquals(FailureKind.Server, failed.kind)
        assertEquals("TTS_NOT_CONFIGURED", failed.code)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun sharedTextAndLinksSendOnlyWhatTheyHave() = runBlocking {
        server.enqueue(json("""{"accepted":true}""", 202))
        server.enqueue(json("""{"accepted":true}""", 202))
        api.shareText(session(), "general", "Meet at 9", null, null, "Calendar?").value()
        api.shareText(session(), "2", null, "https://example.com/a", "An article", null).value()
        val text = server.takeRequest()
        assertEquals("POST", text.method)
        assertEquals("/api/app/share", text.path)
        assertEquals("""{"channel":"general","text":"Meet at 9","note":"Calendar?"}""", text.body.readUtf8())
        assertEquals("""{"channel":"2","url":"https://example.com/a","title":"An article"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun aSharedFileGoesAsRawBytesWithItsNameChannelAndNoteInHeaders() = runBlocking {
        server.enqueue(json("""{"accepted":true}""", 202))
        val pdf = byteArrayOf(37, 80, 68, 70)
        api.shareFile(session(), "3", "Quarterly report.pdf", "application/pdf", pdf, "Summarise this").value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/share", request.path)
        assertEquals("application/pdf", request.getHeader("Content-Type"))
        assertEquals("Quarterly%20report.pdf", request.getHeader("X-Share-Name"))
        assertEquals("3", request.getHeader("X-Share-Channel"))
        assertEquals("Summarise%20this", request.getHeader("X-Share-Note"))
        assertArrayEquals(pdf, request.body.readByteArray())
    }

    @Test
    fun aSharedFileWithNoNoteSendsNoNoteHeader() = runBlocking {
        server.enqueue(json("""{"accepted":true}""", 202))
        api.shareFile(session(), "general", "a.txt", "text/plain", byteArrayOf(1), null).value()
        assertNull(server.takeRequest().getHeader("X-Share-Note"))
    }

    @Test
    fun aRefusedShareKeepsTheServersWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"SHARE_TOO_LARGE","message":"That one is too big to hand over (15 MB limit)."}}""", 413))
        val failed = api.shareFile(session(), "general", "a.pdf", "application/pdf", byteArrayOf(1), null) as ApiResult.Failed
        assertEquals("SHARE_TOO_LARGE", failed.code)
    }
}
