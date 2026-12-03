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
    ) = VoiceInputViewModel(prefs, gateway, sessions, recorder) { scope: CoroutineScope ->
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
}
