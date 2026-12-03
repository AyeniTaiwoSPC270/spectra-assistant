package ng.spectra.app.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ChatChannelTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private fun message(id: Long, role: String, text: String, agent: String? = null) = MessageDto(id, role, agent, text, id)
    private fun event(channelId: String, id: Long) = ServerEvent("channel_message", """{"type":"channel_message","channelId":"$channelId","id":$id,"role":"assistant"}""")
    private fun repo(gateway: FakeGateway) = ChatRepository(gateway, pollMs = 30_000, debounceMs = 300, clock = { 1_000L })
    private fun texts(state: ChatState) = state.messages.map { "${it.role}:${it.text}:${it.state}" }

    @Test
    fun loadsTheNewestPageAndMarksItRead() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "user", "hi"), message(2, "assistant", "hello"), message(3, "agent", "Found four.", "scout"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        assertTrue(channel.state.value.loading)
        runCurrent()
        val state = channel.state.value
        assertFalse(state.loading)
        assertEquals(listOf("Me:hi:Sent", "Spectra:hello:Sent", "Teammate:Found four.:Sent"), texts(state))
        assertEquals("scout", state.messages[2].author)
        assertFalse(state.waiting)
        assertEquals(listOf("7" to 3L), gateway.reads)
    }

    @Test
    fun aSentMessageShowsAtOnceAndIsReplacedWhenTheServerHasIt() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        gateway.onSend = { channelId, text ->
            gateway.pages.getValue(channelId) += message(11, "user", text)
            gateway.pages.getValue(channelId) += message(12, "assistant", "On it.")
            gateway.bus.tryEmit(event(channelId, 12))
        }
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("Plan Saturday.")
        runCurrent()
        assertEquals(listOf("Spectra:hello:Sent", "Me:Plan Saturday.:Sending"), texts(channel.state.value))
        assertTrue(channel.state.value.waiting)
        advanceTimeBy(400)
        runCurrent()
        assertEquals(listOf("Spectra:hello:Sent", "Me:Plan Saturday.:Sent", "Spectra:On it.:Sent"), texts(channel.state.value))
        assertFalse(channel.state.value.waiting)
    }

    @Test
    fun twoIdenticalMessagesAreMatchedOneAtATime() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Ok(SendResponse(true, null))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("ok")
        channel.send("ok")
        runCurrent()
        gateway.pages["7"] = mutableListOf(message(1, "user", "ok"))
        gateway.bus.tryEmit(event("7", 1))
        advanceTimeBy(400)
        runCurrent()
        assertEquals(listOf("Me:ok:Sent", "Me:ok:Sending"), texts(channel.state.value))
    }

    @Test
    fun aFailedSendIsMarkedAndCanBeRetried() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("hello")
        runCurrent()
        assertEquals(listOf("Me:hello:Failed"), texts(channel.state.value))
        assertFalse(channel.state.value.waiting)
        gateway.sendResult = ApiResult.Ok(SendResponse(true, 5))
        channel.retry(channel.state.value.messages.single().key)
        runCurrent()
        assertEquals(listOf("Me:hello:Sending"), texts(channel.state.value))
        assertEquals(2, gateway.sent.size)
    }

    @Test
    fun eventsForAnotherChannelAreIgnored() = runTest {
        val gateway = FakeGateway()
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        val calls = gateway.messagesCalls
        gateway.bus.tryEmit(event("8", 4))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(calls, gateway.messagesCalls)
        assertTrue(channel.state.value.messages.isEmpty())
    }

    @Test
    fun theTimerFindsMessagesThatNoEventAnnounced() = runTest {
        val gateway = FakeGateway()
        val channel = repo(gateway).open(session, "general", backgroundScope)
        runCurrent()
        gateway.pages["general"] = mutableListOf(message(5, "assistant", "from telegram"))
        advanceTimeBy(30_001)
        runCurrent()
        assertEquals(listOf("Spectra:from telegram:Sent"), texts(channel.state.value))
        assertEquals(listOf("general" to 5L), gateway.reads)
    }

    @Test
    fun aFailedFirstLoadIsRetriedOnTheTimer() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unreachable, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.loadFailed)
        gateway.messagesFailure = null
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        advanceTimeBy(30_001)
        runCurrent()
        assertFalse(channel.state.value.loadFailed)
        assertEquals(listOf("Spectra:hello:Sent"), texts(channel.state.value))
    }

    @Test
    fun aRevokedTokenSignsOut() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.signedOut)
    }

    @Test
    fun herReplyStillPendingAfterTheLastMessageIsMineKeepsHerWaiting() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "user", "are you there"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertTrue(channel.state.value.waiting)
    }

    private fun progress(channelId: String, label: String?) =
        ServerEvent("channel_progress", """{"type":"channel_progress","channelId":"$channelId","label":${label?.let { "\"$it\"" } ?: "null"}}""")

    @Test
    fun whatSheSaysSheIsDoingShowsWhileSheWorksAndGoesWhenTheReplyArrives() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        channel.send("find me a flat")
        runCurrent()
        assertTrue(channel.state.value.waiting)
        assertEquals(null, channel.state.value.progress)
        gateway.bus.tryEmit(progress("7", "Looking things up"))
        runCurrent()
        assertEquals("Looking things up", channel.state.value.progress)
        gateway.bus.tryEmit(progress("7", "Preparing a message"))
        runCurrent()
        assertEquals("Preparing a message", channel.state.value.progress)
        gateway.pages.getValue("7") += message(2, "user", "find me a flat")
        gateway.pages.getValue("7") += message(3, "assistant", "Found three.")
        gateway.bus.tryEmit(event("7", 3))
        advanceTimeBy(400)
        runCurrent()
        assertEquals(null, channel.state.value.progress)
        assertFalse(channel.state.value.waiting)
    }

    @Test
    fun progressForAnotherChannelOrWhenNotWaitingIsIgnored() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "assistant", "hello"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        gateway.bus.tryEmit(progress("8", "Making a picture"))
        gateway.bus.tryEmit(progress("7", "Making a picture"))
        runCurrent()
        assertEquals("nothing is shown unless a reply is awaited", null, channel.state.value.progress)
    }

    @Test
    fun onlyAReplyThatArrivesLiveIsMarkedToBeTypedInNeverHistory() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(message(1, "user", "hi"), message(2, "assistant", "hello"))
        val channel = repo(gateway).open(session, "7", backgroundScope)
        runCurrent()
        assertEquals("history is shown at once", null, channel.state.value.reveal)
        gateway.pages.getValue("7") += message(3, "assistant", "A new one.")
        gateway.bus.tryEmit(event("7", 3))
        advanceTimeBy(400)
        runCurrent()
        assertEquals("s3", channel.state.value.reveal)
    }
}
