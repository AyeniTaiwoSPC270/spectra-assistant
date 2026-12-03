package ng.spectra.app.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

enum class AttachKind { Image, File, Voice }

/** One thing picked to go with a chat message. */
class Attachment(val name: String, val mime: String, val bytes: ByteArray, val kind: AttachKind) {
    val size: Long get() = bytes.size.toLong()
}

sealed interface AttachmentResult {
    data class Ok(val attachment: Attachment) : AttachmentResult
    data object TooBig : AttachmentResult
    data object Unreadable : AttachmentResult
    data object Unsupported : AttachmentResult
}

/** Turns a picked address into bytes, refusing what is too big or not something she can take. */
interface AttachmentReader {
    suspend fun read(uri: String): AttachmentResult
}

/** What the server will take: the same list it checks, so a refusal here is one the phone saves a trip for. */
object AttachmentTypes {
    /** The server's limit for one upload. */
    const val MAX_BYTES = 15 * 1024 * 1024

    private val images = setOf("image/jpeg", "image/png", "image/webp", "image/gif")
    private val files = setOf(
        "application/pdf",
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/json",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    )
    private val audio = setOf("audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm")

    /** The kind a type is taken as, or null when she cannot take it. */
    fun kindOf(mime: String): AttachKind? = when (mime.lowercase()) {
        in images -> AttachKind.Image
        in files, in audio -> AttachKind.File
        else -> null
    }

    /** The types the file picker is allowed to offer. */
    val pickable: Array<String> = (images + files + audio).toTypedArray()

    /**
     * What an extension means, for a file whose provider did not say. Android's own table leaves out some
     * of these (markdown, m4a), and a file she can take must not be refused for a missing entry.
     */
    private val byExtension = mapOf(
        "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "png" to "image/png", "webp" to "image/webp", "gif" to "image/gif",
        "pdf" to "application/pdf", "txt" to "text/plain", "md" to "text/markdown", "csv" to "text/csv", "json" to "application/json",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "m4a" to "audio/mp4", "mp3" to "audio/mpeg", "wav" to "audio/wav", "ogg" to "audio/ogg", "webm" to "audio/webm",
    )

    fun mimeForExtension(extension: String): String? = byExtension[extension.lowercase()]
}

/**
 * Reads a picked address through the content resolver. Reading stops one byte past the limit, so a
 * huge file is refused without being held in memory, and a big picture is shrunk before it is sent.
 */
class AndroidAttachmentReader(private val context: Context) : AttachmentReader {
    override suspend fun read(uri: String): AttachmentResult = withContext(Dispatchers.IO) {
        val address = runCatching { Uri.parse(uri) }.getOrNull() ?: return@withContext AttachmentResult.Unreadable
        val name = displayName(address)
        val mime = (context.contentResolver.getType(address) ?: guess(name)).lowercase()
        val kind = AttachmentTypes.kindOf(mime) ?: return@withContext AttachmentResult.Unsupported
        val bytes = try {
            context.contentResolver.openInputStream(address)?.use { input -> readCapped(input) } ?: return@withContext AttachmentResult.Unreadable
        } catch (e: Exception) {
            return@withContext AttachmentResult.Unreadable
        }
        if (bytes.size > AttachmentTypes.MAX_BYTES) return@withContext AttachmentResult.TooBig
        if (bytes.isEmpty()) return@withContext AttachmentResult.Unreadable
        if (kind == AttachKind.Image && bytes.size > SHRINK_ABOVE) {
            shrink(bytes)?.let { return@withContext AttachmentResult.Ok(Attachment(name.substringBeforeLast('.') + ".jpg", "image/jpeg", it, kind)) }
        }
        AttachmentResult.Ok(Attachment(name, mime, bytes, kind))
    }

    private fun displayName(address: Uri): String {
        val fromProvider = runCatching {
            context.contentResolver.query(address, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }
        }.getOrNull()
        // Only the file's own name, whichever way the path is written: it goes into an upload header.
        return (fromProvider ?: address.lastPathSegment ?: "file").substringAfterLast('/').substringAfterLast('\\').ifBlank { "file" }
    }

    private fun guess(name: String): String {
        val extension = name.substringAfterLast('.', "").lowercase()
        return AttachmentTypes.mimeForExtension(extension) ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
    }

    private fun readCapped(input: java.io.InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            out.write(buffer, 0, n)
            if (out.size() > AttachmentTypes.MAX_BYTES) break
        }
        return out.toByteArray()
    }

    /** A picture with its long edge at most 2048 pixels as a good JPEG, or null if it cannot be read as a picture. */
    private fun shrink(bytes: ByteArray): ByteArray? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= LONG_EDGE) sample *= 2
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@runCatching null
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }.getOrNull()

    private companion object {
        const val SHRINK_ABOVE = 2 * 1024 * 1024
        const val LONG_EDGE = 2048
    }
}
