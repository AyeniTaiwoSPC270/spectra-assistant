package ng.spectra.app.voice

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import java.io.File

/** Records one clip while the owner holds the mic on screen. */
interface ClipRecorder {
    fun start(): Boolean

    /** The clip as AAC in an MP4 container, or null if it was too short to be anything but a stray tap. */
    fun stop(): ByteArray?
}

/**
 * Tap to talk: records to a file in the cache, reads it back when stopped, and deletes it at once.
 * Nothing is kept: the clip leaves the phone for transcription and is gone from it.
 */
class TapRecorder(private val context: Context) : ClipRecorder {
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var startedAt = 0L

    override fun start(): Boolean {
        stop()
        val target = File.createTempFile("clip", ".m4a", context.cacheDir)
        @Suppress("DEPRECATION")
        val made = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        return try {
            made.setAudioSource(MediaRecorder.AudioSource.MIC)
            made.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            made.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            made.setAudioSamplingRate(16_000)
            made.setAudioEncodingBitRate(64_000)
            made.setAudioChannels(1)
            made.setMaxDuration(60_000)
            made.setOutputFile(target.absolutePath)
            made.prepare()
            made.start()
            recorder = made
            file = target
            startedAt = SystemClock.elapsedRealtime()
            true
        } catch (e: Exception) {
            runCatching { made.release() }
            target.delete()
            false
        }
    }

    override fun stop(): ByteArray? {
        val active = recorder ?: return null
        val clip = file
        recorder = null
        file = null
        val length = SystemClock.elapsedRealtime() - startedAt
        try {
            active.stop()
        } catch (e: RuntimeException) {
            // Stopped before it had anything to write: no clip.
        } finally {
            active.release()
        }
        val bytes = try {
            clip?.readBytes()
        } finally {
            clip?.delete()
        }
        return if (length < MIN_MS || bytes == null || bytes.isEmpty()) null else bytes
    }

    private companion object {
        const val MIN_MS = 400
    }
}
