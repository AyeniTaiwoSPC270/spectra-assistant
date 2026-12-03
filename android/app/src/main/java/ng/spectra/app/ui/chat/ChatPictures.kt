package ng.spectra.app.ui.chat

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Spectra
import java.net.HttpURLConnection
import java.net.URL

data class Picture(val title: String, val url: String)

/** A reply's words, and the pictures that travelled with it as markdown image lines. */
data class ReplyParts(val text: String, val pictures: List<Picture>, val files: List<AttachedFile> = emptyList())

object ChatPictures {
    private val Line = Regex("^!\\[([^\\]]*)]\\((https?://[^\\s()]+)\\)\\s*$")
    private val FileLine = Regex("^\\[\\[file:([0-9a-f]{32})\\|([^|\\[\\]\\n]+)\\|([^|\\[\\]\\n]+)\\|(\\d{1,10})]]\\s*$")

    fun split(text: String): ReplyParts {
        val pictures = mutableListOf<Picture>()
        val files = mutableListOf<AttachedFile>()
        val kept = text.lines().filter { line ->
            val picture = Line.matchEntire(line.trim())
            val file = FileLine.matchEntire(line.trim())
            if (picture != null) pictures += Picture(picture.groupValues[1].ifBlank { "picture" }, picture.groupValues[2])
            if (file != null) files += AttachedFile(file.groupValues[1], file.groupValues[2].trim(), file.groupValues[3].trim(), file.groupValues[4].toLong())
            picture == null && file == null
        }
        return ReplyParts(kept.joinToString("\n").trim(), pictures, files)
    }
}

private const val MAX_BYTES = 10 * 1024 * 1024
private const val TARGET_WIDTH = 900

private val Cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
    override fun sizeOf(key: String, value: Bitmap) = value.byteCount
}

/** Fetches and shrinks a picture. Only http(s), at most 10 MB, and null for anything that goes wrong. */
internal suspend fun loadPicture(url: String): Bitmap? = Cache.get(url) ?: withContext(Dispatchers.IO) {
    runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 20_000
        connection.instanceFollowRedirects = true
        val bytes = try {
            if (connection.responseCode != 200) return@runCatching null
            if (connection.contentLengthLong > MAX_BYTES) return@runCatching null
            connection.inputStream.use { stream ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val read = stream.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    if (out.size() > MAX_BYTES) return@runCatching null
                }
                out.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= TARGET_WIDTH) sample *= 2
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }.getOrNull()?.also { Cache.put(url, it) }
}

/** One picture in a bubble: the image when it loads, otherwise a plain note, and either way a tap opens the full picture. */
@Composable
fun ReplyPicture(picture: Picture, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val context = LocalContext.current
    val bitmap by produceState<Bitmap?>(Cache.get(picture.url), picture.url) { value = loadPicture(picture.url) }
    val shape = RoundedCornerShape(16.dp)
    Box(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .pressable({ runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(picture.url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }, Role.Button)
            .semantics { contentDescription = "Picture: ${picture.title}. Opens it." },
        contentAlignment = Alignment.Center,
    ) {
        val shown = bitmap
        if (shown != null) {
            Image(shown.asImageBitmap(), picture.title, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
        } else {
            SText(
                "Picture: ${picture.title}\nTap to open it",
                Modifier.fillMaxWidth().heightIn(min = 96.dp).padding(16.dp),
                color = c.inkSoft,
            )
        }
    }
}
