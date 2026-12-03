package ng.spectra.app.ui.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.LibraryGateway
import ng.spectra.app.data.SessionManager
import java.io.File

/** Getting her words or a file out of the app: to another app, or onto the clipboard. */
interface ShareOut {
    fun shareText(text: String)
    fun copy(text: String)

    /** Fetches the file from her server and offers it to another app. */
    fun shareFile(file: AttachedFile)
}

/** What happens in previews and tests that do not look at sharing. */
object NoShareOut : ShareOut {
    override fun shareText(text: String) = Unit
    override fun copy(text: String) = Unit
    override fun shareFile(file: AttachedFile) = Unit
}

val LocalShareOut = staticCompositionLocalOf<ShareOut> { NoShareOut }

/** A file name that cannot name a path: only its own characters, nothing that climbs or nests. */
fun safeShareName(name: String): String {
    val base = name.substringAfterLast('/').substringAfterLast('\\')
    return base.replace(Regex("[^\\w.\\- ()]"), "_").trim().take(80).ifBlank { "file" }
}

/**
 * The real one. Text goes through the system share sheet, copying uses the clipboard, and a file is
 * fetched with the pairing token (to this server only), written into the cache as one file and handed
 * over through the app's own file provider, so the other app gets that one file and nothing else.
 */
class AndroidShareOut(
    private val context: Context,
    private val sessions: SessionManager,
    private val files: LibraryGateway,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main),
    /** How one cache file becomes an address another app may read. Swapped in tests, where the real provider cannot run. */
    private val uriFor: (File) -> Uri = { FileProvider.getUriForFile(context, "${context.packageName}.files", it) },
) : ShareOut {
    override fun shareText(text: String) {
        if (text.isBlank()) return
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        start(Intent.createChooser(send, "Share"))
    }

    override fun copy(text: String) {
        if (text.isBlank()) return
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Spectra", text))
        Toast.makeText(context, "Copied.", Toast.LENGTH_SHORT).show()
    }

    override fun shareFile(file: AttachedFile) {
        val session = sessions.session.value
        if (session == null) {
            Toast.makeText(context, "Pair this phone first.", Toast.LENGTH_SHORT).show()
            return
        }
        scope.launch {
            val bytes = (files.fileBytes(session, file.id) as? ApiResult.Ok)?.value
            if (bytes == null) {
                Toast.makeText(context, "I couldn't get that file just now.", Toast.LENGTH_SHORT).show()
                return@launch
            }
            // A full disk or a provider that will not answer must end in a message, never in a crash.
            val uri = withContext(Dispatchers.IO) {
                runCatching {
                    val folder = File(context.cacheDir, "shared").also { it.mkdirs() }
                    folder.listFiles()?.forEach { it.delete() }
                    uriFor(File(folder, safeShareName(file.name)).also { it.writeBytes(bytes) })
                }.getOrNull()
            }
            if (uri == null) {
                Toast.makeText(context, "I couldn't share that file just now.", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val send = Intent(Intent.ACTION_SEND)
                .setType(file.mime.ifBlank { "application/octet-stream" })
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            start(Intent.createChooser(send, "Share").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        }
    }

    private fun start(intent: Intent) {
        runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
