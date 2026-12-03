package ng.spectra.app.data

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class TeamMemoryApiTest {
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
    fun theTeamParsesLooksNotesAndTheLimit() = runBlocking {
        server.enqueue(json("""{"items":[{"name":"analyst","role":"Compares prices.","tools":["web","files"],"look":{"shape":3,"hue":1},"notes":2,"lastJob":"Found three"}],"limit":8,"groups":["web","files"]}"""))
        val team = api.team(session()).value()
        assertEquals("/api/app/team", server.takeRequest().path)
        assertEquals(8, team.limit)
        assertEquals(listOf("web", "files"), team.items.single().tools)
        assertEquals(LookDto(3, 1), team.items.single().look)
        assertEquals("Found three", team.items.single().lastJob)
    }

    @Test
    fun makingATeammateSendsOnlyTheFieldsItHas() = runBlocking {
        server.enqueue(json("""{"name":"analyst"}""", 201))
        api.createTeammate(session(), TeammateWrite(name = "analyst", role = "Compares prices.", tools = listOf("web"), look = LookDto(3, 1))).value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/team", request.path)
        assertEquals("""{"name":"analyst","role":"Compares prices.","tools":["web"],"look":{"shape":3,"hue":1}}""", request.body.readUtf8())
    }

    @Test
    fun changingATeammateNeverSendsNulls() = runBlocking {
        server.enqueue(json("""{"name":"analyst"}"""))
        api.updateTeammate(session(), "analyst", TeammateWrite(look = LookDto(0, 2))).value()
        val request = server.takeRequest()
        assertEquals("PATCH", request.method)
        assertEquals("/api/app/team/analyst", request.path)
        assertEquals("""{"look":{"shape":0,"hue":2}}""", request.body.readUtf8())
    }

    @Test
    fun lettingATeammateGoIsADelete() = runBlocking {
        server.enqueue(json("""{"name":"analyst"}"""))
        api.dropTeammate(session(), "analyst").value()
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/app/team/analyst", request.path)
    }

    @Test
    fun aFullTeamIsRefusedWithItsCodeAndWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"TEAM_FULL","message":"The team is full at 8. Let one go first."}}""", 409))
        val failed = api.createTeammate(session(), TeammateWrite(name = "x", role = "A role long enough.")) as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("TEAM_FULL", failed.code)
        assertEquals("The team is full at 8. Let one go first.", failed.message)
    }

    @Test
    fun memoryShowsWhereEachFactCameFrom() = runBlocking {
        server.enqueue(
            json(
                """{"profile":[{"id":1,"content":"He is a student."}],
                "items":[{"id":5,"content":"He prefers tea.","tags":["tea"],"source":"owner_told","kind":"fact","age":"today","volatile":false,"expiresAt":null},
                         {"id":6,"content":"He lives near Wuse.","tags":[],"source":"auto","kind":"fact","age":"2 days ago","volatile":true,"expiresAt":null}],
                "lessons":[{"id":3,"kind":"correction","text":"Be briefer"}],"counts":{"told":1,"auto":1}}""",
            ),
        )
        val memory = api.memory(session()).value()
        assertEquals("/api/app/memory", server.takeRequest().path)
        assertEquals("He is a student.", memory.profile.single().content)
        assertEquals(listOf("owner_told", "auto"), memory.items.map { it.source })
        assertTrue(memory.items[1].volatile)
        assertEquals(MemoryCounts(1, 1), memory.counts)
        assertEquals("Be briefer", memory.lessons.single().text)
    }

    @Test
    fun editingAndForgettingOneMemoryUseTheExistingRoutes() = runBlocking {
        server.enqueue(json("""{"id":5}"""))
        server.enqueue(MockResponse().setResponseCode(204))
        api.editMemory(session(), 5, "He prefers coffee.").value()
        api.forgetMemory(session(), 5).value()
        val edit = server.takeRequest()
        assertEquals("PATCH", edit.method)
        assertEquals("/api/memories/5", edit.path)
        assertEquals("""{"content":"He prefers coffee."}""", edit.body.readUtf8())
        val forget = server.takeRequest()
        assertEquals("DELETE", forget.method)
        assertEquals("/api/memories/5", forget.path)
    }

    @Test
    fun forgettingWhatShePickedUpReportsHowMany() = runBlocking {
        server.enqueue(json("""{"deleted":7}"""))
        val deleted = api.forgetAuto(session()).value()
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/app/memory?source=auto", request.path)
        assertEquals(7, deleted)
    }

    @Test
    fun forgettingALessonIsADelete() = runBlocking {
        server.enqueue(json("""{"id":3}"""))
        api.forgetLesson(session(), 3).value()
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/app/memory/lessons/3", request.path)
    }
}
