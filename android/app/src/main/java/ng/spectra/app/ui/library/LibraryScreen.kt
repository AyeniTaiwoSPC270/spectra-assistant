package ng.spectra.app.ui.library

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import ng.spectra.app.data.LibraryItemDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.chat.AttachedFile
import ng.spectra.app.ui.chat.FileLabels
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class LibraryActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onFilter: (LibraryFilter) -> Unit = {},
    val onSelect: (Long?) -> Unit = {},
    val onMore: () -> Unit = {},
    val onSave: (LibraryItemDto) -> Unit = {},
    val onShare: ((LibraryItemDto) -> Unit)? = null,
    /** Opens the chat with a message about this file, for him to finish and send. Null hides the button. */
    val onRevise: ((LibraryItemDto) -> Unit)? = null,
    val onAskDelete: (LibraryItemDto) -> Unit = {},
    val onCancelDelete: () -> Unit = {},
    val onConfirmDelete: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** Where a thing came from, in words. */
fun sourceLine(item: LibraryItemDto) = if (item.source == "made") "She made this" else "You sent this"

/** The start of a message asking her to change this file. He finishes it and sends it himself. */
fun LibraryItemDto.reviseDraft() = "Revise \"$name\": "

fun LibraryItemDto.asFile() = AttachedFile(fileId, name, mime, size)

/** What she made and what he sent, until he deletes it. */
@Composable
fun LibraryScreen(
    ui: LibraryUi,
    actions: LibraryActions,
    modifier: Modifier = Modifier,
    thumbnail: suspend (LibraryItemDto) -> ByteArray? = { null },
    /** Shown as the Artifacts section of the Work tab: no way back, because a tab has nowhere to go back to. */
    topLevel: Boolean = false,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar(if (topLevel) "Artifacts" else "Library", CharState.Idle, if (topLevel) null else actions.onBack)
            when (ui) {
                LibraryUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Opening the Library", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is LibraryUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is LibraryUi.Ready -> LibraryContent(ui, actions, thumbnail)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

private fun LibraryFilter.count(ui: LibraryUi.Ready) = when (this) {
    LibraryFilter.All -> ui.counts.all
    LibraryFilter.Images -> ui.counts.image
    LibraryFilter.Documents -> ui.counts.document
    LibraryFilter.Other -> ui.counts.other
}

@Composable
private fun LibraryContent(ui: LibraryUi.Ready, actions: LibraryActions, thumbnail: suspend (LibraryItemDto) -> ByteArray?) {
    val c = Spectra.colors
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(horizontal = Space.gutter, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // Two rows of two would be tidier, but four short labels fit one row on a small phone.
            LibraryFilter.entries.forEach { filter -> ChoiceChip("${filter.label} ${filter.count(ui)}", ui.filter == filter, { actions.onFilter(filter) }) }
        }
        if (ui.items.isEmpty() && ui.error == null) {
            EmptyState(
                "Nothing here yet",
                "Send her a picture or a document from the chat, or ask her to write something, and it will be kept here.",
                state = CharState.Idle,
            )
            return
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            ui.error?.let { message ->
                item(key = "error") {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Spectre(CharState.Oops, 32.dp)
                        SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                        TextAction("Dismiss", actions.onDismiss)
                    }
                }
            }
            items(ui.items, key = { it.id }) { item -> LibraryRow(item, ui, actions, thumbnail) }
            if (ui.hasMore) item(key = "more") { TextAction("Show older", actions.onMore, Modifier.fillMaxWidth(), enabled = !ui.busy) }
        }
    }
}

@Composable
private fun LibraryRow(item: LibraryItemDto, ui: LibraryUi.Ready, actions: LibraryActions, thumbnail: suspend (LibraryItemDto) -> ByteArray?) {
    val c = Spectra.colors
    val open = ui.selected == item.id
    Column(Modifier.fillMaxWidth().spectraCard(Spectra.shapes.medium).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().pressable({ actions.onSelect(item.id) }, androidx.compose.ui.semantics.Role.Button),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Thumb(item, thumbnail)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                SText(item.name, style = Spectra.type.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
                SText("${sourceLine(item)} · ${FileLabels.size(item.size)}", style = Spectra.type.bodySmall, color = c.inkSoft)
                if (item.summary.isNotBlank()) SText(item.summary, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (open) {
            if (ui.confirmDelete?.id == item.id) {
                SText("Delete ${item.name}? It is removed for good.", style = Spectra.type.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Keep it", actions.onCancelDelete, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Delete", actions.onConfirmDelete, Modifier.weight(1f), enabled = !ui.busy)
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextAction("Save", { actions.onSave(item) })
                    actions.onShare?.let { share -> TextAction("Share", { share(item) }) }
                    actions.onRevise?.let { revise -> TextAction("Revise this", { revise(item) }) }
                    TextAction("Delete", { actions.onAskDelete(item) }, color = c.needs)
                }
            }
        }
    }
}

@Composable
private fun Thumb(item: LibraryItemDto, thumbnail: suspend (LibraryItemDto) -> ByteArray?) {
    val c = Spectra.colors
    val bitmap by produceState<Bitmap?>(null, item.fileId) { value = if (item.kind == "image") decode(thumbnail(item)) else null }
    Box(Modifier.size(56.dp).clip(Spectra.shapes.small).background(c.ground), contentAlignment = Alignment.Center) {
        val picture = bitmap
        if (picture != null) Image(picture.asImageBitmap(), item.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else SText(FileLabels.kind(item.asFile()), style = Spectra.type.label, color = c.inkSoft)
    }
}

/** A picture small enough to hold, or null when the bytes are not a picture. */
private suspend fun decode(bytes: ByteArray?): Bitmap? = withContext(Dispatchers.Default) {
    if (bytes == null || bytes.isEmpty()) return@withContext null
    runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= 256 && bounds.outHeight / (sample * 2) >= 256) sample *= 2
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }.getOrNull()
}
