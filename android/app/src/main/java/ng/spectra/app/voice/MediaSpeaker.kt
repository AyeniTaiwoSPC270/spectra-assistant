package ng.spectra.app.voice

import android.content.Context
import android.media.MediaPlayer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import ng.spectra.app.data.SpokenAudio
import java.io.File
import kotlin.coroutines.resume

/** Plays her reply from a temporary file that is deleted as soon as it is over or stopped. */
class MediaSpeaker(private val context: Context) : Speaker {
    @Volatile private var player: MediaPlayer? = null
    @Volatile private var finish: (() -> Unit)? = null

    override suspend fun speak(audio: SpokenAudio) {
        val file = File.createTempFile("say", ".${audio.extension}", context.cacheDir).also { it.writeBytes(audio.bytes) }
        try {
            withContext(Dispatchers.Main) {
                suspendCancellableCoroutine { cont ->
                    val made = MediaPlayer()
                    player = made
                    finish = { if (cont.isActive) cont.resume(Unit) }
                    made.setOnCompletionListener { finish?.invoke() }
                    made.setOnErrorListener { _, _, _ ->
                        finish?.invoke()
                        true
                    }
                    cont.invokeOnCancellation { runCatching { made.stop() } }
                    try {
                        made.setDataSource(file.absolutePath)
                        made.prepare()
                        made.start()
                    } catch (e: Exception) {
                        finish?.invoke()
                    }
                }
            }
        } finally {
            player?.let { runCatching { it.release() } }
            player = null
            finish = null
            file.delete()
        }
    }

    override fun stop() {
        player?.let { runCatching { it.stop() } }
        finish?.invoke()
    }
}
