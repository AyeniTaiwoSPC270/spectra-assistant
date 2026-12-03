package ng.spectra.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.AttachKind
import ng.spectra.app.data.Attachment
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Spectra

data class AttachActions(
    val onOpenMenu: () -> Unit = {},
    val onCloseMenu: () -> Unit = {},
    val onPhoto: () -> Unit = {},
    val onCamera: () -> Unit = {},
    val onFile: () -> Unit = {},
    val onVoice: () -> Unit = {},
    val onStopVoice: () -> Unit = {},
    val onClear: () -> Unit = {},
    val onDismissError: () -> Unit = {},
)

/** The words on a chip: what kind of thing it is, its name and its size. */
fun chipLabel(attachment: Attachment): String {
    val size = FileLabels.size(attachment.size)
    return when (attachment.kind) {
        AttachKind.Voice -> "Voice note · $size"
        else -> "${FileLabels.kind(AttachedFile("", attachment.name, attachment.mime, attachment.size))} · ${attachment.name} · $size"
    }
}

/**
 * The line above the message box: a way to attach something, or what has been attached with a way to
 * remove it, or the recording in progress with a way to stop it. A problem is said in plain words.
 */
@Composable
fun AttachBar(ui: AttachUi, actions: AttachActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        ui.error?.let { message ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall, color = c.needs)
                TextAction("Dismiss", actions.onDismissError)
            }
        }
        val attachment = ui.attachment
        when {
            ui.recording -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SText("Recording a voice note…", Modifier.weight(1f), color = c.needs)
                SpectraButton("Stop", actions.onStopVoice, kind = ButtonKind.Secondary)
            }
            ui.reading -> SText("Getting it ready…", style = Spectra.type.bodySmall, color = c.inkSoft)
            attachment != null -> Row(
                Modifier.fillMaxWidth().spectraCard(Spectra.shapes.pill).padding(start = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SText(chipLabel(attachment), Modifier.weight(1f), style = Spectra.type.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                TextAction("Remove", actions.onClear, enabled = !ui.sending)
            }
            else -> TextAction("Attach a picture, file or voice note", actions.onOpenMenu)
        }
    }
}

/** The four ways to attach something, over a dimmed chat. It is drawn in the screen, not in a dialog window. */
@Composable
fun AttachMenu(actions: AttachActions, modifier: Modifier = Modifier) {
    Box(
        modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { actions.onCloseMenu() } },
        contentAlignment = Alignment.BottomCenter,
    ) {
        CardColumn(Modifier.navigationBarsPadding().padding(12.dp).pointerInput(Unit) { detectTapGestures { } }, spacing = 8.dp) {
            SText("Attach", style = Spectra.type.heading)
            SpectraButton("Photo from gallery", actions.onPhoto, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            SpectraButton("Take a photo", actions.onCamera, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            SpectraButton("File or document", actions.onFile, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            SpectraButton("Voice note", actions.onVoice, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            SText("She can look at pictures, read documents and listen to voice notes. A voice note is turned into words and not kept.", style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft)
            TextAction("Cancel", actions.onCloseMenu)
        }
    }
}
