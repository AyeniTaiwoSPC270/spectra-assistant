package ng.spectra.app.share

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Spectra

/** A sheet from the bottom, drawn in the same tree (not a platform dialog window), over whatever app he shared from. */
@Composable
fun ShareSheet(
    state: ShareViewModel.State,
    onChoose: (String) -> Unit,
    onNote: (String) -> Unit,
    onSend: () -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f)), contentAlignment = Alignment.BottomCenter) {
        Column(
            Modifier.fillMaxWidth().spectraShadow(Spectra.shapes.sheet).background(c.ground, Spectra.shapes.sheet).navigationBarsPadding().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            SText("Hand this to Spectra", style = Spectra.type.title)
            state.items.forEach { item -> Preview(item) }
            if (state.items.isEmpty()) SText("There is nothing here I can take.", color = c.inkSoft)
            SText("SEND IT TO", style = Spectra.type.label, color = c.inkSoft)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                state.targets.forEach { target -> ChoiceChip(target.name, state.chosen == target.id, { onChoose(target.id) }) }
            }
            SpectraTextField(value = state.note, onValueChange = onNote, label = "Add a note for her", placeholder = "What should I do with it?")
            state.error?.let { message ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spectre(CharState.Oops, 32.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Cancel", onCancel, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton(if (state.busy) "Sending" else "Send", onSend, Modifier.weight(1f), enabled = !state.busy && state.items.isNotEmpty())
            }
        }
    }
}

@Composable
private fun Preview(item: ShareItem) {
    val c = Spectra.colors
    val (label, body) = when (item) {
        is ShareItem.Text -> "TEXT" to item.text
        is ShareItem.Link -> "LINK" to (item.title?.let { "$it\n" }.orEmpty() + item.url)
        is ShareItem.File -> (if (item.mime.startsWith("image/")) "PICTURE" else "FILE") to "${item.name}${if (item.size >= 0) ", ${size(item.size)}" else ""}"
    }
    Column(Modifier.fillMaxWidth().background(c.surface, Spectra.shapes.small).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SText(label, style = Spectra.type.label, color = c.inkSoft)
        SText(body, style = Spectra.type.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
    }
}

private fun size(bytes: Long) = if (bytes >= 1024 * 1024) "%.1f MB".format(bytes / (1024.0 * 1024.0)) else "${maxOf(1, bytes / 1024)} KB"
