package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class LibraryFeedApiTest {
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
    fun theLibraryParsesItemsCountsAndPaging() = runBlocking {
        server.enqueue(
            json(
                """{"items":[{"id":9,"kind":"image","name":"receipt.jpg","mime":"image/jpeg","size":2048,"source":"upload","channel":"general","summary":"A receipt from a bakery.","fileId":"${"a".repeat(32)}","createdAt":1800000000000}],
                "hasMore":true,"counts":{"all":5,"image":2,"document":2,"other":1}}""",
            ),
        )
        val page = api.library(session()).value()
        assertEquals("/api/app/library", server.takeRequest().path)
        assertEquals("A receipt from a bakery.", page.items.single().summary)
        assertEquals("upload", page.items.single().source)
        assertEquals(2048L, page.items.single().size)
        assertTrue(page.hasMore)
        assertEquals(LibraryCounts(5, 2, 2, 1), page.counts)
    }

    @Test
    fun theLibraryFiltersByKindAndPagesByTheLastIdSeen() = runBlocking {
        server.enqueue(json("""{"items":[],"hasMore":false,"counts":{}}"""))
        api.library(session(), kind = "image", before = 9).value()
        assertEquals("/api/app/library?kind=image&before=9", server.takeRequest().path)
    }

    @Test
    fun deletingAnItemIsADeleteAndAFileComesBackAsRawBytes() = runBlocking {
        server.enqueue(json("""{"ok":true,"removed":true}"""))
        api.deleteItem(session(), 9).value()
        val delete = server.takeRequest()
        assertEquals("DELETE", delete.method)
        assertEquals("/api/app/library/9", delete.path)

        val bytes = byteArrayOf(1, 2, 3, 4, 5)
        server.enqueue(MockResponse().setHeader("Content-Type", "image/jpeg").setBody(Buffer().write(bytes)))
        val fileId = "b".repeat(32)
        assertArrayEquals(bytes, api.fileBytes(session(), fileId).value())
        val get = server.takeRequest()
        assertEquals("/api/app/files/$fileId", get.path)
        assertEquals("Bearer $token", get.getHeader("Authorization"))
    }

    @Test
    fun theFeedParsesIdeasTheSwitchAndTheRefreshesLeft() = runBlocking {
        server.enqueue(json("""{"enabled":true,"items":[{"id":3,"title":"Compare phone plans","why":"You said you are saving data.","goal":"Compare three plans","topic":"phones","status":"new","createdAt":1800000000000}],"refreshesLeft":2}"""))
        val feed = api.feed(session()).value()
        assertEquals("/api/app/feed", server.takeRequest().path)
        assertTrue(feed.enabled)
        assertEquals(2, feed.refreshesLeft)
        assertEquals("You said you are saving data.", feed.items.single().why)
    }

    @Test
    fun anOffFeedParsesAsOffWithNoIdeas() = runBlocking {
        server.enqueue(json("""{"enabled":false,"items":[],"refreshesLeft":3}"""))
        val feed = api.feed(session()).value()
        assertFalse(feed.enabled)
        assertTrue(feed.items.isEmpty())
    }

    @Test
    fun votingSendsUpOrDownAndDismissingIsAPost() = runBlocking {
        server.enqueue(json("""{"id":3,"status":"liked"}"""))
        api.vote(session(), 3, up = true).value()
        val up = server.takeRequest()
        assertEquals("/api/app/feed/3/vote", up.path)
        assertEquals("""{"vote":"up"}""", up.body.readUtf8())

        server.enqueue(json("""{"id":3,"status":"disliked"}"""))
        api.vote(session(), 3, up = false).value()
        assertEquals("""{"vote":"down"}""", server.takeRequest().body.readUtf8())

        server.enqueue(json("""{"id":3,"status":"dismissed"}"""))
        api.dismiss(session(), 3).value()
        val dismiss = server.takeRequest()
        assertEquals("POST", dismiss.method)
        assertEquals("/api/app/feed/3/dismiss", dismiss.path)
    }

    @Test
    fun doingAnIdeaReturnsTheTaskItStartedAndARefreshReturnsHowManyWereAdded() = runBlocking {
        server.enqueue(json("""{"runId":41}""", 201))
        assertEquals(41L, api.startIdea(session(), 3).value())
        assertEquals("/api/app/feed/3/start", server.takeRequest().path)

        server.enqueue(json("""{"added":2}"""))
        assertEquals(2, api.refresh(session()).value())
        assertEquals("/api/app/feed/refresh", server.takeRequest().path)
    }

    @Test
    fun tooManyRefreshesIsLockedWithItsCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"REFRESH_LIMIT","message":"That is enough refreshes for today."}}""", 429))
        val result = api.refresh(session()) as ApiResult.Failed
        assertEquals(FailureKind.Locked, result.kind)
        assertEquals("REFRESH_LIMIT", result.code)
    }

    @Test
    fun theFeedSwitchIsAPutWithJustTheFlag() = runBlocking {
        server.enqueue(json("""{"enabled":true}"""))
        api.setEnabled(session(), true).value()
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals("/api/app/feed/settings", request.path)
        assertEquals("""{"enabled":true}""", request.body.readUtf8())
    }
}
