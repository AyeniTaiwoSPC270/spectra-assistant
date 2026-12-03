package ng.spectra.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Spectra

/** What a long-press has to offer for one message: its words, and any files that came with it. */
data class MenuContent(val text: String, val files: List<AttachedFile>)

/** The words as he reads them, without file or picture lines, and the files, whoever said it. */
fun menuContent(message: ChatMessage): MenuContent =
    if (message.role == Role.Me) {
        UserMessage.parse(message.text).let { MenuContent(it.text, it.files) }
    } else {
        ChatPictures.split(message.text).let { MenuContent(it.text, it.files) }
    }

/**
 * Share, copy or save a reply, a message or a file, over a dimmed chat. It is drawn in the screen, not in a
 * dialog window, and tapping outside closes it.
 */
@Composable
fun MessageMenu(content: MenuContent, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val out = LocalShareOut.current
    val save = LocalFileSaver.current
    Box(
        modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onDismiss() } },
        contentAlignment = Alignment.BottomCenter,
    ) {
        CardColumn(Modifier.navigationBarsPadding().padding(12.dp).pointerInput(Unit) { detectTapGestures { } }, spacing = 8.dp) {
            SText("This message", style = Spectra.type.heading)
            if (content.text.isNotBlank()) {
                SpectraButton("Share", { out.shareText(content.text); onDismiss() }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                SpectraButton("Copy", { out.copy(content.text); onDismiss() }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }
            content.files.forEach { file ->
                SpectraButton("Share ${file.name}", { out.shareFile(file); onDismiss() }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                SpectraButton("Save ${file.name}", { save(file); onDismiss() }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }
            TextAction("Cancel", onDismiss)
        }
    }
}
