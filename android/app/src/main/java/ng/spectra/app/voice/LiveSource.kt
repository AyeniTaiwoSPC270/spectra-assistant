package ng.spectra.app.voice

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlin.math.max

/**
 * The microphone in live mode. It listens only between [next] being called and [stop], keeps nothing
 * except the phrase [Vad] hands back, and never writes audio to disk. The communication source asks
 * the phone for echo cancellation where it has it, so her own voice is less likely to interrupt her.
 */
class LiveSource(private val vad: Vad = Vad()) : UtteranceSource {
    @Volatile private var speaking = false
    @Volatile private var stopped = false
    private var record: AudioRecord? = null

    override suspend fun next(): Utterance? = withContext(Dispatchers.IO) {
        val audio = record ?: open() ?: return@withContext null
        val frame = ShortArray(vad.frameSamples)
        while (isActive && !stopped) {
            var read = 0
            while (read < frame.size && isActive && !stopped) {
                val n = audio.read(frame, read, frame.size - read)
                if (n <= 0) return@withContext null
                read += n
            }
            if (read < frame.size) break
            when (vad.feed(frame.copyOf(), if (speaking) 2.5 else 1.0)) {
                Vad.Event.Ended -> return@withContext Utterance(vad.takeUtterance(), SAMPLE_RATE)
                Vad.Event.TooShort -> vad.takeUtterance()
                else -> Unit
            }
        }
        null
    }

    @SuppressLint("MissingPermission")
    private fun open(): AudioRecord? {
        if (stopped) return null
        return try {
            val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val made = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                max(minimum, vad.frameSamples * 2 * 4),
            )
            if (made.state != AudioRecord.STATE_INITIALIZED) {
                made.release()
                return null
            }
            if (AcousticEchoCanceler.isAvailable()) runCatching { AcousticEchoCanceler.create(made.audioSessionId)?.enabled = true }
            made.startRecording()
            record = made
            made
        } catch (e: SecurityException) {
            null
        }
    }

    override fun setSpeaking(on: Boolean) {
        speaking = on
    }

    override fun stop() {
        stopped = true
        record?.let { runCatching { it.stop() }; it.release() }
        record = null
    }

    private companion object {
        const val SAMPLE_RATE = 16_000
    }
}
