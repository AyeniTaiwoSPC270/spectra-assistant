package ng.spectra.app.ui.chat

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Spectra

/** A file she made for the phone: kept on the server, saved to the phone only when he taps it. */
data class AttachedFile(val id: String, val name: String, val mime: String, val size: Long)

/** What happens when he taps a file. The real one downloads it; tests and previews do nothing. */
val LocalFileSaver = staticCompositionLocalOf<(AttachedFile) -> Unit> { {} }

object FileLabels {
    fun size(bytes: Long): String = when {
        bytes >= 1024 * 1024 -> "%.1f MB".format(bytes / (1024.0 * 1024.0))
        bytes >= 1024 -> "${bytes / 1024} KB"
        else -> "$bytes bytes"
    }

    /** The short word on the file's badge, from its type or its name. */
    fun kind(file: AttachedFile): String {
        val ext = file.name.substringAfterLast('.', "").lowercase()
        return when {
            file.mime == "application/pdf" || ext == "pdf" -> "PDF"
            ext in setOf("doc", "docx") -> "DOC"
            ext in setOf("ppt", "pptx") -> "SLIDES"
            ext in setOf("xls", "xlsx", "csv") -> "SHEET"
            file.mime.startsWith("image/") -> "IMAGE"
            file.mime.startsWith("audio/") -> "AUDIO"
            ext == "md" || file.mime.startsWith("text/") -> "TEXT"
            else -> "FILE"
        }
    }
}

/** A card for one file, with its type, name and size, that saves it when tapped. */
@Composable
fun ReplyFile(file: AttachedFile, onSave: (AttachedFile) -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val kind = FileLabels.kind(file)
    val size = FileLabels.size(file.size)
    Row(
        modifier
            .widthIn(max = 280.dp)
            .fillMaxWidth()
            .spectraCard()
            .pressable({ onSave(file) }, Role.Button)
            .semantics { contentDescription = "$kind file ${file.name}, $size. Saves it to your downloads." }
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SText(kind, Modifier.background(c.primary, Spectra.shapes.small).padding(horizontal = 10.dp, vertical = 6.dp), style = Spectra.type.label, color = c.onPrimary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SText(file.name, maxLines = 2, overflow = TextOverflow.Ellipsis)
            SText("$size · Tap to save", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
    }
}

/**
 * Saves a file through Android's download manager: it shows its own notification, the file lands in
 * Downloads, and the pairing token goes only to the server this phone is paired with.
 */
fun downloadSaver(context: Context, sessions: SessionManager): (AttachedFile) -> Unit = { file ->
    val session = sessions.session.value
    if (session == null) {
        Toast.makeText(context, "Pair this phone first.", Toast.LENGTH_SHORT).show()
    } else {
        runCatching {
            val request = DownloadManager.Request(Uri.parse("${session.baseUrl}/api/app/files/${file.id}"))
                .addRequestHeader("Authorization", "Bearer ${session.token}")
                .setTitle(file.name)
                .setMimeType(file.mime)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, file.name)
            context.getSystemService(DownloadManager::class.java).enqueue(request)
        }.onSuccess {
            Toast.makeText(context, "Saving ${file.name} to Downloads", Toast.LENGTH_SHORT).show()
        }.onFailure {
            Toast.makeText(context, "I could not save that file.", Toast.LENGTH_SHORT).show()
        }
    }
}
