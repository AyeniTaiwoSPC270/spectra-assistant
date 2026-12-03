package ng.spectra.app.voice

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Session
import ng.spectra.app.data.SpokenAudio
import ng.spectra.app.data.VoiceGateway

/** One spoken phrase of 16-bit mono PCM. */
class Utterance(val pcm: ShortArray, val sampleRate: Int)

/** The microphone in live mode, with speech detection. Records nothing outside the phrase it hands back. */
interface UtteranceSource {
    /** Waits for the next whole phrase; null once stopped. */
    suspend fun next(): Utterance?

    /** While she speaks, only a clear interruption counts, because the mic can hear her. */
    fun setSpeaking(on: Boolean)
    fun stop()
}

interface Speaker {
    /** Returns when the reply has finished playing or was stopped. */
    suspend fun speak(audio: SpokenAudio)
    fun stop()
}

interface ChatPort {
    suspend fun newestId(channelId: String): Long
    suspend fun send(channelId: String, text: String): Boolean

    /** Her next reply after [afterId], or null if none came in time. */
    suspend fun awaitReply(channelId: String, afterId: Long, timeoutMs: Long): String?
}

sealed interface VoiceState {
    data object Idle : VoiceState
    data object Listening : VoiceState
    data object Transcribing : VoiceState
    data object Thinking : VoiceState
    data object Speaking : VoiceState

    /** Something went wrong; she is still listening unless the session was stopped. */
    data class Problem(val message: String) : VoiceState
}

/**
 * Live conversation: she listens, writes down what was said, sends it, waits for the reply, reads it
 * aloud, and listens again. Speaking over her stops her and starts the next turn. It only runs while
 * [start] has been called and the owner has not stopped it; nothing here listens in the background.
 */
class VoiceSession(
    private val scope: CoroutineScope,
    private val source: UtteranceSource,
    private val gateway: VoiceGateway,
    private val chat: ChatPort,
    private val speaker: Speaker,
    private val session: () -> Session?,
    private val channelId: String,
    private val replyTimeoutMs: Long = 90_000,
) {
    private val mutable = MutableStateFlow<VoiceState>(VoiceState.Idle)
    val state: StateFlow<VoiceState> = mutable.asStateFlow()
    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        val current = session()
        if (current == null) {
            mutable.value = VoiceState.Problem("Pair this phone first.")
            return
        }
        job = scope.launch { loop(current) }
    }

    fun stop() {
        job?.cancel()
        job = null
        source.stop()
        speaker.stop()
        mutable.value = VoiceState.Idle
    }

    private suspend fun loop(session: Session) {
        mutable.value = VoiceState.Listening
        var interrupted: Utterance? = null
        while (true) {
            val utterance = interrupted ?: source.next() ?: break
            interrupted = null
            mutable.value = VoiceState.Transcribing
            val words = when (val heard = gateway.transcribe(session, Wav.encode(utterance.pcm, utterance.sampleRate), "audio/wav")) {
                is ApiResult.Ok -> heard.value.text.trim()
                is ApiResult.Failed -> {
                    if (heard.kind == FailureKind.Unauthorized) break
                    mutable.value = VoiceState.Problem("I couldn't hear that. Try again.")
                    continue
                }
            }
            if (words.isEmpty()) {
                mutable.value = VoiceState.Listening
                continue
            }
            mutable.value = VoiceState.Thinking
            val before = chat.newestId(channelId)
            if (!chat.send(channelId, words)) {
                mutable.value = VoiceState.Problem("I couldn't send that. Try again.")
                continue
            }
            val reply = chat.awaitReply(channelId, before, replyTimeoutMs)
            if (reply == null) {
                mutable.value = VoiceState.Problem("She did not answer in time.")
                continue
            }
            interrupted = speakReply(session, reply)
            mutable.value = VoiceState.Listening
        }
        mutable.value = VoiceState.Idle
    }

    /** Reads her reply aloud. If he speaks over her she stops, and what he said is returned as the next turn. */
    private suspend fun speakReply(session: Session, reply: String): Utterance? {
        mutable.value = VoiceState.Speaking
        source.setSpeaking(true)
        val watcher = scope.async { source.next()?.also { speaker.stop() } }
        try {
            // If the voice cannot be made, the reply is already in the chat as text; she just does not say it.
            val spoken = gateway.say(session, SpeechText.forSpeaking(reply))
            if (spoken is ApiResult.Ok) speaker.speak(spoken.value)
        } finally {
            source.setSpeaking(false)
        }
        return if (watcher.isCompleted) watcher.await() else {
            watcher.cancel()
            null
        }
    }
}
