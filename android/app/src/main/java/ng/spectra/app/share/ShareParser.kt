package ng.spectra.app.share

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns

sealed interface ShareItem {
    data class Text(val text: String) : ShareItem
    data class Link(val url: String, val title: String?) : ShareItem
    data class File(val uri: Uri, val name: String, val mime: String, val size: Long) : ShareItem
}

/** What another app handed over, as items Spectra understands. At most five, in the order given. */
object ShareParser {
    private const val MAX_ITEMS = 5
    private val UrlOnly = Regex("^https?://\\S+$")

    fun parse(intent: Intent, resolver: ContentResolver): List<ShareItem> {
        val items = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(streams(intent).firstOrNull()?.let { file(it, intent.type, resolver) } ?: text(intent))
            Intent.ACTION_SEND_MULTIPLE -> streams(intent).mapNotNull { file(it, intent.type, resolver) }
            else -> emptyList()
        }
        return items.take(MAX_ITEMS)
    }

    @Suppress("DEPRECATION")
    private fun streams(intent: Intent): List<Uri> = when (intent.action) {
        Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
        else -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    }

    private fun text(intent: Intent): ShareItem? {
        val words = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (words.isEmpty()) return null
        val title = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim()?.takeIf { it.isNotEmpty() }
        return if (UrlOnly.matches(words)) ShareItem.Link(words, title) else ShareItem.Text(words)
    }

    /** Only content addresses are accepted: a file:// path would let another app point us at any file on the phone. */
    private fun file(uri: Uri, declared: String?, resolver: ContentResolver): ShareItem.File? {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return null
        var name = uri.lastPathSegment ?: "file"
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { cursor.getString(it)?.let { shown -> name = shown } }
                cursor.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !cursor.isNull(it) }?.let { size = cursor.getLong(it) }
            }
        }
        val mime = resolver.getType(uri) ?: declared ?: "application/octet-stream"
        return ShareItem.File(uri, name, mime, size)
    }
}
