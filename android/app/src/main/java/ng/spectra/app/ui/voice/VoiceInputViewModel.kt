package ng.spectra.app.ui.voice

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.Role
import ng.spectra.app.data.SendState
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.VoiceGateway
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.voice.ClipRecorder
import ng.spectra.app.voice.Speaker
import ng.spectra.app.voice.SpeechText
import ng.spectra.app.voice.VoiceSession
import ng.spectra.app.voice.VoiceState

/**
 * The mic button in a chat. In tap mode it dictates: record, write it down, hand the words to the
 * message box (never sending them). In live mode it runs a live conversation until stopped, and it
 * is stopped whenever the screen is left. The microphone permission is asked for by the screen
 * before it calls [onMic].
 *
 * It also reads her replies aloud when the owner has switched that on: only a reply that arrives
 * while this chat is open, never what was already there, and never anything that came while the
 * screen was away. Live conversation reads its own replies.
 */
class VoiceInputViewModel(
    private val prefs: Preferences,
    private val gateway: VoiceGateway,
    private val sessions: SessionManager,
    private val recorder: ClipRecorder,
    private val speaker: Speaker,
    private val liveFactory: (CoroutineScope) -> VoiceSession,
) : ViewModel() {
    data class State(
        val mode: VoiceMode,
        val recording: Boolean = false,
        val transcribing: Boolean = false,
        val message: String? = null,
        /** The state of a live conversation while one is running; null otherwise. */
        val live: VoiceState? = null,
    )

    private val mutable = MutableStateFlow(State(prefs.voiceMode))
    val state: StateFlow<State> = mutable.asStateFlow()

    private val words = MutableSharedFlow<String>(extraBufferCapacity = 4)

    /** What was heard in tap mode, to be put in the message box. */
    val transcripts: SharedFlow<String> = words.asSharedFlow()

    private var liveSession: VoiceSession? = null
    private var liveWatch: Job? = null

    // Reading aloud: which replies have been seen, so only a new one is read, and the reading in progress.
    private val seen = HashSet<String>()
    private var baselined = false
    private var reading: Job? = null

    /** The owner may have changed the mode in Me since this screen was made. */
    fun refreshMode() = mutable.update { it.copy(mode = prefs.voiceMode) }

    fun onMic() {
        // Her voice must not be in the way of his: tapping the mic always stops her first.
        stopReading()
        refreshMode()
        when (prefs.voiceMode) {
            VoiceMode.Tap -> toggleTap()
            VoiceMode.Live -> if (liveSession != null) stopLive() else startLive()
        }
    }

    fun denied() = mutable.update { it.copy(message = "I need the microphone to hear you.") }

    private fun toggleTap() {
        val current = mutable.value
        if (current.transcribing) return
        if (!current.recording) {
            if (recorder.start()) mutable.update { it.copy(recording = true, message = null) } else say("I couldn't start the microphone.")
            return
        }
        val clip = recorder.stop()
        mutable.update { it.copy(recording = false) }
        if (clip == null) return say("That was too short. Hold on a little longer.")
        val session = sessions.session.value ?: return
        mutable.update { it.copy(transcribing = true) }
        viewModelScope.launch {
            when (val heard = gateway.transcribe(session, clip, "audio/mp4")) {
                is ApiResult.Ok -> {
                    val text = heard.value.text.trim()
                    if (text.isEmpty()) say("I didn't catch any words.") else words.emit(text)
                }
                is ApiResult.Failed -> {
                    if (heard.kind == FailureKind.Unauthorized) sessions.clear()
                    say(heard.message)
                }
            }
            mutable.update { it.copy(transcribing = false) }
        }
    }

    private fun startLive() {
        val voice = liveFactory(viewModelScope)
        liveSession = voice
        liveWatch = viewModelScope.launch {
            voice.state.collect { latest -> mutable.update { it.copy(live = latest.takeUnless { state -> state is VoiceState.Idle }) } }
        }
        voice.start()
    }

    fun stopLive() {
        liveSession?.stop()
        liveSession = null
        liveWatch?.cancel()
        liveWatch = null
        mutable.update { it.copy(live = null) }
    }

    /**
     * The chat reports what it shows. The first complete list only sets the baseline; after that a new
     * reply (never his own, never one still sending) is read aloud if the switch is on and no live
     * conversation is running. Of a burst of replies only the newest is read.
     */
    fun onMessages(messages: List<ChatMessage>, loaded: Boolean) {
        if (!loaded) return
        val replies = messages.filter { it.role != Role.Me && it.state == SendState.Sent }
        if (!baselined) {
            baselined = true
            seen += replies.map { it.key }
            return
        }
        val fresh = replies.filter { it.key !in seen }
        if (fresh.isEmpty()) return
        seen += fresh.map { it.key }
        val now = mutable.value
        if (!prefs.speakReplies || now.live != null || now.recording || now.transcribing) return
        readAloud(fresh.last().text)
    }

    private fun readAloud(text: String) {
        val session = sessions.session.value ?: return
        val plain = SpeechText.forSpeaking(text)
        if (plain.isEmpty()) return
        stopReading()
        reading = viewModelScope.launch {
            when (val audio = gateway.say(session, plain)) {
                is ApiResult.Ok -> speaker.speak(audio.value)
                is ApiResult.Failed -> {
                    if (audio.kind == FailureKind.Unauthorized) sessions.clear() else say(audio.message)
                }
            }
        }
    }

    fun stopReading() {
        reading?.cancel()
        reading = null
        speaker.stop()
    }

    /** Leaving the screen: a clip being recorded is dropped, reading stops, and live listening ends. */
    fun leave() {
        stopReading()
        // Whatever arrives while the screen is away is not read when it comes back.
        baselined = false
        if (mutable.value.recording) {
            recorder.stop()
            mutable.update { it.copy(recording = false) }
        }
        stopLive()
    }

    private fun say(message: String) = mutable.update { it.copy(message = message) }

    override fun onCleared() {
        leave()
    }
}
