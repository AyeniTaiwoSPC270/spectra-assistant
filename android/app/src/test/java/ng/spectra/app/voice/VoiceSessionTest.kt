package ng.spectra.app.voice

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeVoiceGateway
import ng.spectra.app.data.Session
import ng.spectra.app.data.SpokenAudio
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class VoiceSessionTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private class FakeSource : UtteranceSource {
        val queue = Channel<Utterance>(Channel.UNLIMITED)
        val speakingFlags = mutableListOf<Boolean>()
        var stopped = false

        override suspend fun next(): Utterance? = queue.receiveCatching().getOrNull()

        override fun setSpeaking(on: Boolean) {
            speakingFlags += on
        }

        override fun stop() {
            stopped = true
            queue.close()
        }

        fun hear() {
            queue.trySend(Utterance(ShortArray(480) { 100 }, 16_000))
        }
    }

    private class FakeChat(vararg replies: String?) : ChatPort {
        val replies = ArrayDeque(replies.toList())
        val sent = mutableListOf<Pair<String, String>>()
        var sendWorks = true

        override suspend fun newestId(channelId: String) = 10L

        override suspend fun send(channelId: String, text: String): Boolean {
            sent += channelId to text
            return sendWorks
        }

        override suspend fun awaitReply(channelId: String, afterId: Long, timeoutMs: Long): String? = replies.removeFirstOrNull()
    }

    private class FakeSpeaker : Speaker {
        val spoken = mutableListOf<Int>()
        var hold: CompletableDeferred<Unit>? = null
        var stops = 0

        override suspend fun speak(audio: SpokenAudio) {
            spoken += audio.bytes.size
            hold?.await()
        }

        override fun stop() {
            stops += 1
            hold?.complete(Unit)
        }
    }

    private class Rig(scope: TestScope, val chat: FakeChat, sessionOrNull: Session?) {
        val source = FakeSource()
        val gateway = FakeVoiceGateway()
        val speaker = FakeSpeaker()
        val voice = VoiceSession(scope.backgroundScope, source, gateway, chat, speaker, { sessionOrNull }, "general", replyTimeoutMs = 1_000)
    }

    private fun TestScope.rig(chat: FakeChat = FakeChat("Hi there"), paired: Boolean = true) = Rig(this, chat, if (paired) session else null)

    @Test
    fun aSpokenLineIsWrittenDownSentAnsweredAndReadAloudThenSheListensAgain() = runTest {
        val rig = rig()
        rig.gateway.hears("hello")
        rig.voice.start()
        runCurrent()
        assertEquals(VoiceState.Listening, rig.voice.state.value)
        rig.source.hear()
        runCurrent()
        assertEquals(listOf("general" to "hello"), rig.chat.sent)
        assertEquals(listOf("Hi there"), rig.gateway.said)
        assertEquals(listOf(3), rig.speaker.spoken)
        assertEquals(listOf(true, false), rig.source.speakingFlags)
        assertEquals("audio/wav", rig.gateway.transcribed.single().second)
        assertTrue("a wav header plus the samples", rig.gateway.transcribed.single().first == 44 + 480 * 2)
        assertEquals(VoiceState.Listening, rig.voice.state.value)
    }

    @Test
    fun silenceSendsNothing() = runTest {
        val rig = rig()
        rig.gateway.hears("")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertTrue(rig.chat.sent.isEmpty())
        assertEquals(VoiceState.Listening, rig.voice.state.value)
    }

    @Test
    fun aFailedTranscriptionIsAProblemAndSheKeepsListening() = runTest {
        val rig = rig()
        rig.gateway.transcripts.addLast(ApiResult.Failed(FailureKind.Server, "down"))
        rig.gateway.hears("second try")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertEquals(VoiceState.Problem("I couldn't hear that. Try again."), rig.voice.state.value)
        rig.source.hear()
        runCurrent()
        assertEquals(listOf("general" to "second try"), rig.chat.sent)
    }

    @Test
    fun aMessageThatCouldNotBeSentIsAProblem() = runTest {
        val rig = rig(FakeChat("unused").apply { sendWorks = false })
        rig.gateway.hears("hello")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertEquals(VoiceState.Problem("I couldn't send that. Try again."), rig.voice.state.value)
        assertTrue(rig.speaker.spoken.isEmpty())
    }

    @Test
    fun noReplyInTimeIsAProblemNotASilentHang() = runTest {
        val rig = rig(FakeChat(null))
        rig.gateway.hears("hello")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertEquals(VoiceState.Problem("She did not answer in time."), rig.voice.state.value)
    }

    @Test
    fun aVoiceThatCannotBeMadeStillLeavesTheReplyInTheChatAndGoesBackToListening() = runTest {
        val rig = rig()
        rig.gateway.sayResult = ApiResult.Failed(FailureKind.Server, "no voice", "TTS_NOT_CONFIGURED")
        rig.gateway.hears("hello")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertTrue(rig.speaker.spoken.isEmpty())
        assertEquals(VoiceState.Listening, rig.voice.state.value)
    }

    @Test
    fun speakingOverHerStopsHerAndTheNewLineIsTheNextTurn() = runTest {
        val rig = rig(FakeChat("A long reply that goes on and on.", "Stopping."))
        rig.speaker.hold = CompletableDeferred()
        rig.gateway.hears("tell me a story", "stop that")
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertEquals(VoiceState.Speaking, rig.voice.state.value)
        rig.source.hear()
        runCurrent()
        assertTrue("she was stopped", rig.speaker.stops >= 1)
        assertEquals(listOf("general" to "tell me a story", "general" to "stop that"), rig.chat.sent)
    }

    @Test
    fun stoppingEndsEverythingAtOnce() = runTest {
        val rig = rig()
        rig.voice.start()
        runCurrent()
        rig.voice.stop()
        runCurrent()
        assertEquals(VoiceState.Idle, rig.voice.state.value)
        assertTrue(rig.source.stopped)
        assertTrue(rig.speaker.stops >= 1)
    }

    @Test
    fun startingTwiceRunsOneLoop() = runTest {
        val rig = rig()
        rig.gateway.hears("hello")
        rig.voice.start()
        rig.voice.start()
        runCurrent()
        rig.source.hear()
        runCurrent()
        assertEquals(1, rig.chat.sent.size)
    }

    @Test
    fun anUnpairedPhoneDoesNotListen() = runTest {
        val rig = rig(paired = false)
        rig.voice.start()
        runCurrent()
        assertEquals(VoiceState.Problem("Pair this phone first."), rig.voice.state.value)
        assertTrue(rig.source.queue.trySend(Utterance(ShortArray(1), 16_000)).isSuccess)
        runCurrent()
        assertTrue(rig.gateway.transcribed.isEmpty())
    }
}
