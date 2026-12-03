package ng.spectra.app.voice

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.MessageDto
import ng.spectra.app.data.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class GatewayChatPortTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    @Test
    fun theNewestIdIsTheLastMessageOrZeroForAnEmptyChat() = runTest {
        val gateway = FakeGateway()
        val port = GatewayChatPort(gateway, { session })
        assertEquals(0L, port.newestId("general"))
        gateway.pages["general"] = mutableListOf(MessageDto(4, "user", null, "hi", 1), MessageDto(9, "assistant", null, "hello", 2))
        assertEquals(9L, port.newestId("general"))
    }

    @Test
    fun sendingGoesToTheChannel() = runTest {
        val gateway = FakeGateway()
        val port = GatewayChatPort(gateway, { session })
        assertTrue(port.send("general", "hello"))
        assertEquals(listOf("general" to "hello"), gateway.sent)
    }

    @Test
    fun onlyHerOwnNextAnswerIsReturnedAndOthersAreSkipped() = runTest {
        val gateway = FakeGateway()
        gateway.pages["general"] = mutableListOf(MessageDto(1, "user", null, "hi", 1))
        val port = GatewayChatPort(gateway, { session }, pollMs = 1_500)
        val reply = async { port.awaitReply("general", 1, 30_000) }
        advanceTimeBy(1_600)
        gateway.pages["general"]!! += MessageDto(2, "user", null, "and another thing", 2)
        advanceTimeBy(1_500)
        gateway.pages["general"]!! += MessageDto(3, "agent", "scout", "a teammate's report", 3)
        advanceTimeBy(1_500)
        gateway.pages["general"]!! += MessageDto(4, "assistant", null, "Hello back", 4)
        advanceTimeBy(1_500)
        runCurrent()
        assertEquals("Hello back", reply.await())
    }

    @Test
    fun noAnswerInTimeIsNull() = runTest {
        val port = GatewayChatPort(FakeGateway(), { session }, pollMs = 1_500)
        val reply = async { port.awaitReply("general", 0, 5_000) }
        advanceUntilIdle()
        assertNull(reply.await())
    }

    @Test
    fun withoutASessionNothingHappens() = runTest {
        val port = GatewayChatPort(FakeGateway(), { null })
        assertEquals(0L, port.newestId("general"))
        assertTrue(!port.send("general", "x"))
        assertNull(port.awaitReply("general", 0, 1_000))
    }
}
