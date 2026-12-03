package ng.spectra.app.ui.voice

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.SendState
import ng.spectra.app.data.Role
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeVoiceGateway
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpokenAudio
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.voice.ChatPort
import ng.spectra.app.voice.FakeClipRecorder
import ng.spectra.app.voice.Speaker
import ng.spectra.app.voice.Utterance
import ng.spectra.app.voice.UtteranceSource
import ng.spectra.app.voice.VoiceSession
import ng.spectra.app.voice.VoiceState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class VoiceInputViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    private class QuietSource : UtteranceSource {
        private val queue = Channel<Utterance>(Channel.UNLIMITED)
        override suspend fun next(): Utterance? = queue.receiveCatching().getOrNull()
        override fun setSpeaking(on: Boolean) = Unit
        override fun stop() {
            queue.close()
        }
    }

    private object NoChat : ChatPort {
        override suspend fun newestId(channelId: String) = 0L
        override suspend fun send(channelId: String, text: String) = true
        override suspend fun awaitReply(channelId: String, afterId: Long, timeoutMs: Long): String? = null
    }

    private object NoSpeaker : Speaker {
        override suspend fun speak(audio: SpokenAudio) = Unit
        override fun stop() = Unit
    }

    private fun vm(
        prefs: InMemoryPreferences = InMemoryPreferences(),
        gateway: FakeVoiceGateway = FakeVoiceGateway(),
        recorder: FakeClipRecorder = FakeClipRecorder(),
        sessions: SessionManager = sessions(),
        liveStarted: MutableList<VoiceSession> = mutableListOf(),
        speaker: Speaker = NoSpeaker,
    ) = VoiceInputViewModel(prefs, gateway, sessions, recorder, speaker) { scope: CoroutineScope ->
        VoiceSession(scope, QuietSource(), gateway, NoChat, NoSpeaker, { sessions.session.value }, "general").also { liveStarted += it }
    }

    @Test
    fun tappingTheMicRecordsAndTappingAgainWritesItDown() = runTest {
        val gateway = FakeVoiceGateway().apply { hears("call Ada tomorrow") }
        val recorder = FakeClipRecorder()
        val vm = vm(gateway = gateway, recorder = recorder)
        val heard = mutableListOf<String>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { vm.transcripts.toList(heard) }
        vm.onMic()
        assertTrue(vm.state.value.recording)
        vm.onMic()
        runCurrent()
        assertFalse(vm.state.value.recording)
        assertFalse(vm.state.value.transcribing)
        assertEquals(listOf("call Ada tomorrow"), heard)
        assertEquals("audio/mp4", gateway.transcribed.single().second)
        assertEquals(1, recorder.starts)
        assertEquals(1, recorder.stops)
    }

    @Test
    fun aStrayTapIsTooShortToSend() = runTest {
        val gateway = FakeVoiceGateway()
        val vm = vm(gateway = gateway, recorder = FakeClipRecorder(clip = null))
        vm.onMic()
        vm.onMic()
        assertEquals("That was too short. Hold on a little longer.", vm.state.value.message)
        assertTrue(gateway.transcribed.isEmpty())
    }

    @Test
    fun aMicThatWillNotStartIsToldPlainly() = runTest {
        val vm = vm(recorder = FakeClipRecorder(canStart = false))
        vm.onMic()
        assertFalse(vm.state.value.recording)
        assertEquals("I couldn't start the microphone.", vm.state.value.message)
    }

    @Test
    fun silenceAndFailuresAreSaidNotSwallowed() = runTest {
        val gateway = FakeVoiceGateway().apply {
            hears("")
            transcripts.addLast(ApiResult.Failed(FailureKind.Server, "The recording could not be read."))
        }
        val vm = vm(gateway = gateway)
        vm.onMic()
        vm.onMic()
        assertEquals("I didn't catch any words.", vm.state.value.message)
        vm.onMic()
        vm.onMic()
        assertEquals("The recording could not be read.", vm.state.value.message)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeVoiceGateway().apply { transcripts.addLast(ApiResult.Failed(FailureKind.Unauthorized, "no")) }
        val vm = vm(gateway = gateway, sessions = sessions)
        vm.onMic()
        vm.onMic()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }

    @Test
    fun aDeniedPermissionSaysWhyAndStartsNothing() = runTest {
        val recorder = FakeClipRecorder()
        val vm = vm(recorder = recorder)
        vm.denied()
        assertEquals("I need the microphone to hear you.", vm.state.value.message)
        assertEquals(0, recorder.starts)
    }

    @Test
    fun liveModeStartsAConversationAndTheNextTapStopsIt() = runTest {
        val prefs = InMemoryPreferences().apply { voiceMode = VoiceMode.Live }
        val started = mutableListOf<VoiceSession>()
        val vm = vm(prefs = prefs, liveStarted = started)
        vm.onMic()
        runCurrent()
        assertEquals(1, started.size)
        assertEquals(VoiceState.Listening, vm.state.value.live)
        vm.onMic()
        runCurrent()
        assertNull("the overlay goes away once it is stopped", vm.state.value.live)
        assertEquals(VoiceState.Idle, started.single().state.value)
    }

    @Test
    fun leavingTheScreenEndsLiveListeningAndDropsARecording() = runTest {
        val prefs = InMemoryPreferences().apply { voiceMode = VoiceMode.Live }
        val started = mutableListOf<VoiceSession>()
        val live = vm(prefs = prefs, liveStarted = started)
        live.onMic()
        runCurrent()
        live.leave()
        runCurrent()
        assertNull(live.state.value.live)
        assertEquals(VoiceState.Idle, started.single().state.value)

        val recorder = FakeClipRecorder()
        val tap = vm(recorder = recorder)
        tap.onMic()
        tap.leave()
        assertFalse(tap.state.value.recording)
        assertEquals(1, recorder.stops)
    }

    @Test
    fun theModeFollowsTheOwnersSetting() = runTest {
        val prefs = InMemoryPreferences()
        val vm = vm(prefs = prefs)
        assertEquals(VoiceMode.Tap, vm.state.value.mode)
        prefs.voiceMode = VoiceMode.Live
        vm.refreshMode()
        assertEquals(VoiceMode.Live, vm.state.value.mode)
    }

    // ---- reading her replies aloud ----

    private class RecordingSpeaker : Speaker {
        val spoken = mutableListOf<Int>()
        var stops = 0
        override suspend fun speak(audio: SpokenAudio) {
            spoken += audio.bytes.size
        }

        override fun stop() {
            stops += 1
        }
    }

    private fun reply(key: String, text: String, role: Role = Role.Spectra, state: SendState = SendState.Sent) = ChatMessage(key, null, role, null, text, 1, state)

    private class Reading(val vm: VoiceInputViewModel, val gateway: FakeVoiceGateway, val speaker: RecordingSpeaker, val prefs: InMemoryPreferences, val sessions: SessionManager)

    private fun reading(on: Boolean = true, mode: VoiceMode = VoiceMode.Tap, store: InMemoryTokenStore = InMemoryTokenStore()): Reading {
        val prefs = InMemoryPreferences().apply {
            speakReplies = on
            voiceMode = mode
        }
        val gateway = FakeVoiceGateway()
        val speaker = RecordingSpeaker()
        val sessions = sessions(store)
        return Reading(vm(prefs = prefs, gateway = gateway, sessions = sessions, speaker = speaker), gateway, speaker, prefs, sessions)
    }

    private val welcome = reply("a", "Welcome back.")

    @Test
    fun aReplyThatArrivesWhileTheChatIsOpenIsReadAloudAsPlainWords() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("m", "Hi", Role.Me), reply("b", "It is **done**. See https://example.com/x")), loaded = true)
        assertEquals(listOf("It is done. See a link"), r.gateway.said)
        assertEquals(1, r.speaker.spoken.size)
    }

    @Test
    fun whatWasAlreadyThereWhenTheChatOpenedIsNeverRead() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = false)
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome), loaded = true)
        assertTrue(r.gateway.said.isEmpty())
    }

    @Test
    fun withTheSwitchOffNothingIsReadAndTurningItOnReadsOnlyWhatComesNext() = runTest {
        val r = reading(on = false)
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("b", "Missed while off.")), loaded = true)
        assertTrue(r.gateway.said.isEmpty())
        r.prefs.speakReplies = true
        r.vm.onMessages(listOf(welcome, reply("b", "Missed while off.")), loaded = true)
        assertTrue("what was missed is not read later", r.gateway.said.isEmpty())
        r.vm.onMessages(listOf(welcome, reply("b", "Missed while off."), reply("c", "Now on.")), loaded = true)
        assertEquals(listOf("Now on."), r.gateway.said)
    }

    @Test
    fun hisOwnMessagesAndRepliesStillSendingAreNeverRead() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("m", "Remind me at nine", Role.Me), reply("s", "Typing...", state = SendState.Sending)), loaded = true)
        assertTrue(r.gateway.said.isEmpty())
    }

    @Test
    fun ofABurstOfRepliesOnlyTheNewestIsRead() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("b", "Scout's report.", Role.Teammate), reply("c", "And my summary.")), loaded = true)
        assertEquals(listOf("And my summary."), r.gateway.said)
    }

    @Test
    fun aLiveConversationReadsItsOwnRepliesSoNothingExtraIsRead() = runTest {
        val r = reading(mode = VoiceMode.Live)
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMic()
        runCurrent()
        assertEquals(VoiceState.Listening, r.vm.state.value.live)
        r.vm.onMessages(listOf(welcome, reply("b", "Spoken by the live session.")), loaded = true)
        assertTrue(r.gateway.said.isEmpty())
        r.vm.stopLive()
        r.vm.onMessages(listOf(welcome, reply("b", "Spoken by the live session.")), loaded = true)
        assertTrue("and it is not read once live has stopped either", r.gateway.said.isEmpty())
    }

    @Test
    fun tappingTheMicStopsHerFirst() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("b", "A long answer.")), loaded = true)
        val before = r.speaker.stops
        r.vm.onMic()
        assertTrue(r.speaker.stops > before)
    }

    @Test
    fun leavingStopsReadingAndNothingThatCameWhileAwayIsReadOnReturn() = runTest {
        val r = reading()
        r.vm.onMessages(listOf(welcome), loaded = true)
        val before = r.speaker.stops
        r.vm.leave()
        assertTrue(r.speaker.stops > before)
        // Back on the screen: the reply that came while it was away is part of the new baseline.
        val whileAway = reply("b", "Came while you were away.")
        r.vm.onMessages(listOf(welcome, whileAway), loaded = true)
        assertTrue(r.gateway.said.isEmpty())
        r.vm.onMessages(listOf(welcome, whileAway, reply("c", "Arrives now.")), loaded = true)
        assertEquals(listOf("Arrives now."), r.gateway.said)
    }

    @Test
    fun aVoiceThatCannotSpeakSaysSoAndARevokedTokenSignsOut() = runTest {
        val r = reading()
        r.gateway.sayResult = ApiResult.Failed(FailureKind.Server, "Spoken replies are not set up on the server.")
        r.vm.onMessages(listOf(welcome), loaded = true)
        r.vm.onMessages(listOf(welcome, reply("b", "Hello.")), loaded = true)
        assertEquals("Spoken replies are not set up on the server.", r.vm.state.value.message)
        assertTrue(r.speaker.spoken.isEmpty())

        r.gateway.sayResult = ApiResult.Failed(FailureKind.Unauthorized, "no")
        r.vm.onMessages(listOf(welcome, reply("b", "Hello."), reply("c", "Hello again.")), loaded = true)
        assertNull(r.sessions.session.value)
    }
}
