package ng.spectra.app.data

import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Android forbids network reads on the main thread. A coroutine resumes on the thread that
 * called it, so reading a response body after await() would read it on the main thread: small
 * answers arrive already buffered and hide the bug, and a larger one (the first page of a chat)
 * crashes the app. A single thread called "fake-main" stands in for the main thread here.
 */
class SpectraApiThreadingTest {
    private val session = { base: String -> Session(base, "spd_" + "a".repeat(64), "Test phone") }

    private fun run(call: suspend (SpectraApi, String) -> Unit): List<String> {
        val server = MockWebServer().also { it.start() }
        val readOn = CopyOnWriteArrayList<String>()
        val client = OkHttpClient.Builder()
            .eventListener(object : EventListener() {
                override fun responseBodyEnd(call: Call, byteCount: Long) {
                    readOn += Thread.currentThread().name
                }
            })
            .build()
        val fakeMain = Executors.newSingleThreadExecutor { Thread(it, "fake-main") }.asCoroutineDispatcher()
        try {
            server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"items":[],"hasMore":false}"""))
            runBlocking(fakeMain) { call(SpectraApi(client), server.url("/").toString().trimEnd('/')) }
        } finally {
            fakeMain.close()
            server.shutdown()
        }
        return readOn
    }

    @Test
    fun aMessagePageIsReadOffTheCallersThread() {
        val readOn = run { api, base -> api.messages(session(base), "general") }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    // The new reads: whether the answer parses is beside the point here, only where the body is read.
    @Test
    fun theTimelineIsReadOffTheCallersThread() {
        val readOn = run { api, base -> api.timeline(session(base)) }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    @Test
    fun noticesAreReadOffTheCallersThread() {
        val readOn = run { api, base -> api.notices(session(base), 0) }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    // The new areas: rules (a JSON read), a stored file and a screenshot (raw bytes, one of them with headers).
    @Test
    fun theRulesAreReadOffTheCallersThread() {
        val readOn = run { api, base -> api.rules(session(base)) }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    @Test
    fun aLibraryFileIsReadOffTheCallersThread() {
        val readOn = run { api, base -> api.fileBytes(session(base), "a".repeat(32)) }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    @Test
    fun aScreenshotIsReadOffTheCallersThread() {
        val readOn = run { api, base -> api.screenshot(session(base)) }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }

    @Test
    fun pairingIsReadOffTheCallersThreadToo() {
        val readOn = run { api, base -> api.pair(base, "AAAA-BBBB", "Pixel") }
        assertTrue("the body was never read", readOn.isNotEmpty())
        assertTrue("the body was read on $readOn", readOn.none { it.startsWith("fake-main") })
    }
}
