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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ComputerRoutinesAgentApiTest {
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
    fun theComputerStateParsesBrowserDesktopAndTeaching() = runBlocking {
        server.enqueue(json("""{"browser":{"running":true},"desktop":{"running":true,"url":"http://100.98.84.88:6080/vnc.html","reachable":true},"teaching":{"active":true,"steps":4}}"""))
        val state = api.computer(session()).value()
        assertEquals("/api/app/computer", server.takeRequest().path)
        assertTrue(state.browser.running)
        assertTrue(state.desktop.reachable)
        assertEquals("http://100.98.84.88:6080/vnc.html", state.desktop.url)
        assertEquals(TeachingState(true, 4), state.teaching)
    }

    @Test
    fun aScreenshotComesBackAsBytesWithItsAgeFromTheHeader() = runBlocking {
        val bytes = byteArrayOf(9, 8, 7)
        server.enqueue(MockResponse().setHeader("Content-Type", "image/jpeg").setHeader("X-Shot-Age-Seconds", "12").setBody(Buffer().write(bytes)))
        val shot = api.screenshot(session()).value()
        assertEquals("/api/app/computer/screenshot", server.takeRequest().path)
        assertArrayEquals(bytes, shot.bytes)
        assertEquals(12, shot.ageSeconds)
    }

    @Test
    fun aMissingAgeHeaderReadsAsFreshAndNoStillIsARefusalWithItsCode() = runBlocking {
        server.enqueue(MockResponse().setHeader("Content-Type", "image/jpeg").setBody(Buffer().write(byteArrayOf(1))))
        assertEquals(0, api.screenshot(session()).value().ageSeconds)

        server.enqueue(json("""{"error":{"code":"NO_SHOT","message":"She isn't using the browser right now."}}""", 404))
        val none = api.screenshot(session()) as ApiResult.Failed
        assertEquals("NO_SHOT", none.code)
        assertEquals("She isn't using the browser right now.", none.message)
    }

    @Test
    fun takingControlReadsTheAddressAndWhetherAPhoneCanOpenIt() = runBlocking {
        server.enqueue(json("""{"url":"http://127.0.0.1:6080/vnc.html","reachable":false,"note":"Set SPECTRA_DESKTOP_PUBLIC_URL."}"""))
        val control = api.control(session()).value()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/app/computer/control", request.path)
        assertFalse(control.reachable)
        assertEquals("Set SPECTRA_DESKTOP_PUBLIC_URL.", control.note)

        server.enqueue(json("""{"ok":true}"""))
        api.release(session()).value()
        assertEquals("/api/app/computer/release", server.takeRequest().path)
    }

    @Test
    fun teachingStartsWithAPostAndStopsWithTheNameOfTheRoutine() = runBlocking {
        server.enqueue(json("""{"ok":true}"""))
        api.teachStart(session()).value()
        assertEquals("/api/app/computer/teach/start", server.takeRequest().path)

        server.enqueue(json("""{"routineId":7,"steps":3}"""))
        val saved = api.teachStop(session(), "Check my balance").value()
        val request = server.takeRequest()
        assertEquals("/api/app/computer/teach/stop", request.path)
        assertEquals("""{"name":"Check my balance"}""", request.body.readUtf8())
        assertEquals(TeachResult(7, 3), saved)
    }

    @Test
    fun nothingRecordedIsARefusalWithItsWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"NOTHING_RECORDED","message":"I did not see anything I could write down."}}""", 422))
        val result = api.teachStop(session(), "Empty") as ApiResult.Failed
        assertEquals("NOTHING_RECORDED", result.code)
        assertEquals(FailureKind.Rejected, result.kind)
    }

    @Test
    fun routinesParseStepsTriggerCountsAndTheLastRun() = runBlocking {
        server.enqueue(
            json(
                """{"items":[{"id":4,"name":"Monday look","phrase":null,"trigger":{"label":"Every Monday at 08:00"},"status":"active","autonomy":"act_with_approval",
                "steps":[{"title":"Look","instruction":"Look at the thing"}],"runCount":3,"successCount":2,"failureCount":1,"lastRun":{"id":40,"state":"done","at":1800000005000}},
                {"id":5,"name":"By hand","trigger":null,"status":"pending","steps":[],"lastRun":null}]}""",
            ),
        )
        val routines = api.routines(session()).value().items
        assertEquals("/api/app/routines", server.takeRequest().path)
        assertEquals("Every Monday at 08:00", routines[0].trigger?.label)
        assertEquals("Look at the thing", routines[0].steps.single().instruction)
        assertEquals(RoutineRunDto(40, "done", 1800000005000), routines[0].lastRun)
        assertEquals(3, routines[0].runCount)
        assertNull(routines[1].trigger)
        assertNull(routines[1].lastRun)
        assertEquals("pending", routines[1].status)
    }

    @Test
    fun routineActionsGoToTheirOwnPathsAndRunReturnsTheTask() = runBlocking {
        for (action in listOf("approve", "reject", "enable", "disable")) {
            server.enqueue(json("""{"ok":true,"id":4}"""))
            api.routineAction(session(), 4, action).value()
            val request = server.takeRequest()
            assertEquals("POST", request.method)
            assertEquals("/api/app/routines/4/$action", request.path)
        }
        server.enqueue(json("""{"ok":true,"runId":88}""", 201))
        assertEquals(88L, api.runRoutine(session(), 4).value())
        assertEquals("/api/app/routines/4/run", server.takeRequest().path)

        server.enqueue(json("""{"ok":true}"""))
        api.deleteRoutine(session(), 4).value()
        val delete = server.takeRequest()
        assertEquals("DELETE", delete.method)
        assertEquals("/api/app/routines/4", delete.path)
    }

    @Test
    fun aPendingRoutineThatCannotBeSwitchedOnIsARefusalWithItsCode() = runBlocking {
        server.enqueue(json("""{"error":{"code":"ROUTINE_PENDING","message":"Approve it first."}}""", 409))
        val result = api.routineAction(session(), 5, "enable") as ApiResult.Failed
        assertEquals("ROUTINE_PENDING", result.code)
    }

    @Test
    fun theAgentParsesPersonaNicknameAndInstructions() = runBlocking {
        server.enqueue(json("""{"persona":{"text":"I am dry and kind.","chars":18,"max":8000},"nickname":"Captain","instructions":[{"id":2,"text":"Keep replies short"}]}"""))
        val agent = api.agent(session()).value()
        assertEquals("/api/app/agent", server.takeRequest().path)
        assertEquals("I am dry and kind.", agent.persona.text)
        assertEquals(8000, agent.persona.max)
        assertEquals("Captain", agent.nickname)
        assertEquals(InstructionDto(2, "Keep replies short"), agent.instructions.single())
    }

    @Test
    fun theAgentWritesAreAPutAPostAndADelete() = runBlocking {
        server.enqueue(json("""{"chars":5}"""))
        api.savePersona(session(), "Warm.").value()
        val persona = server.takeRequest()
        assertEquals("PUT", persona.method)
        assertEquals("/api/app/agent/persona", persona.path)
        assertEquals("""{"text":"Warm."}""", persona.body.readUtf8())

        server.enqueue(json("""{"id":3}""", 201))
        api.addInstruction(session(), "Answer in one line").value()
        val added = server.takeRequest()
        assertEquals("POST", added.method)
        assertEquals("/api/app/agent/instructions", added.path)
        assertEquals("""{"text":"Answer in one line"}""", added.body.readUtf8())

        server.enqueue(json("""{"ok":true}"""))
        api.dropInstruction(session(), 3).value()
        val dropped = server.takeRequest()
        assertEquals("DELETE", dropped.method)
        assertEquals("/api/app/agent/instructions/3", dropped.path)
    }
}
