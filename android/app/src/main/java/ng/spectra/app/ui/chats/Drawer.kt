package ng.spectra.app.ui.chats

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ChatSummaryDto
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Motion
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Everything the drawer can ask for, so the drawer holds no state of its own beyond which menu is open. */
data class DrawerActions(
    val onNewChat: () -> Unit = {},
    val onOpenChat: (ChatSummaryDto) -> Unit = {},
    val onQuery: (String) -> Unit = {},
    val onLibrary: () -> Unit = {},
    val onScheduled: () -> Unit = {},
    val onToday: () -> Unit = {},
    val onTasks: () -> Unit = {},
    val onIdeas: () -> Unit = {},
    val onComputer: () -> Unit = {},
    val onCode: () -> Unit = {},
    val onSettings: () -> Unit = {},
    val onRename: (ChatSummaryDto, String) -> Unit = { _, _ -> },
    val onPin: (ChatSummaryDto, Boolean) -> Unit = { _, _ -> },
    val onDelete: (ChatSummaryDto) -> Unit = {},
    val onDismissNotice: () -> Unit = {},
)

/**
 * The slide-in panel over the screen: a dimmed scrim that closes it when tapped, Back closes it too. It is
 * drawn in the screen's own tree, not in a dialog window, like the menus elsewhere in the app.
 */
@Composable
fun DrawerLayer(open: Boolean, onClose: () -> Unit, modifier: Modifier = Modifier, drawer: @Composable () -> Unit) {
    BackHandler(enabled = open, onBack = onClose)
    val reduce = LocalReduceMotion.current
    val ms = if (reduce) 0 else Motion.SNAP_MS
    Box(modifier.fillMaxSize()) {
        AnimatedVisibility(open, enter = fadeIn(tween(ms)), exit = fadeOut(tween(ms))) {
            Box(Modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onClose() } })
        }
        AnimatedVisibility(open, enter = slideInHorizontally(tween(ms)) { -it }, exit = slideOutHorizontally(tween(ms)) { -it }) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(0.86f)
                    .widthIn(max = 340.dp)
                    .background(Spectra.colors.surface)
                    .pointerInput(Unit) { detectTapGestures { } },
            ) { drawer() }
        }
    }
}

@Composable
fun DrawerContent(ui: ChatsUi, selectedId: String?, name: String, actions: DrawerActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    var menu by remember { mutableStateOf<ChatSummaryDto?>(null) }
    var renaming by remember { mutableStateOf<ChatSummaryDto?>(null) }
    var deleting by remember { mutableStateOf<ChatSummaryDto?>(null) }
    val sections = remember(ui.items, ui.query) { ChatHistory.sections(ui.items, System.currentTimeMillis(), searching = ui.searching) }

    Box(modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            SText("Spectra", Modifier.padding(horizontal = 20.dp, vertical = 14.dp), style = Spectra.type.title)
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                item { NavRow(Glyph.Plus, "New chat", actions.onNewChat, highlighted = true) }
                item { NavRow(Glyph.Library, "Library", actions.onLibrary) }
                item { NavRow(Glyph.Scheduled, "Scheduled", actions.onScheduled) }
                item { NavRow(Glyph.Today, "Today", actions.onToday) }
                item { NavRow(Glyph.Tasks, "Tasks", actions.onTasks) }
                item { NavRow(Glyph.Ideas, "Ideas", actions.onIdeas) }
                item { NavRow(Glyph.Computer, "Computer", actions.onComputer) }
                item { NavRow(Glyph.Code, "Code", actions.onCode) }
                item { SearchField(ui.query, actions.onQuery) }
                ui.notice?.let { line ->
                    item(key = "notice") {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            SText(line, Modifier.weight(1f), style = Spectra.type.bodySmall, color = c.needs)
                            TextAction("Dismiss", actions.onDismissNotice)
                        }
                    }
                }
                when {
                    ui.loading && ui.items.isEmpty() -> item(key = "loading") { Hint("Loading your chats…") }
                    ui.failed -> item(key = "failed") { Hint("I can't reach the server right now.") }
                    sections.isEmpty() && ui.searching -> item(key = "nothing") { Hint("Nothing matches “${ui.query.trim()}”.") }
                    else -> sections.forEach { section ->
                        section.title?.let { title -> item(key = "h-$title") { Heading(title) } }
                        items(section.rows, key = { it.id }) { row ->
                            ChatRow(row, selected = row.id == selectedId, onOpen = { actions.onOpenChat(row) }, onMenu = { if (!row.main) menu = row })
                        }
                    }
                }
            }
            Footer(name, actions.onSettings)
        }
        menu?.let { row ->
            ScrimCard(onDismiss = { menu = null }) {
                SText(row.title, style = Spectra.type.heading, maxLines = 1, overflow = TextOverflow.Ellipsis)
                SpectraButton("Rename", { menu = null; renaming = row }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                SpectraButton(if (row.pinned) "Unpin" else "Pin", { menu = null; actions.onPin(row, !row.pinned) }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                SpectraButton("Delete", { menu = null; deleting = row }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                TextAction("Cancel", { menu = null })
            }
        }
        renaming?.let { row ->
            var text by remember(row.id) { mutableStateOf(if (row.title == "New chat") "" else row.title) }
            ScrimCard(onDismiss = { renaming = null }) {
                SText("Rename chat", style = Spectra.type.heading)
                SpectraTextField(text, { text = it.take(80) }, "Name")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Cancel", { renaming = null }, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Save", { actions.onRename(row, text); renaming = null }, Modifier.weight(1f), enabled = text.isNotBlank())
                }
            }
        }
        deleting?.let { row ->
            ScrimCard(onDismiss = { deleting = null }) {
                SText("Delete this chat?", style = Spectra.type.heading)
                SText("“${row.title}” and everything said in it will be gone. This cannot be undone.", style = Spectra.type.bodySmall, color = c.inkSoft)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Keep it", { deleting = null }, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Delete", { actions.onDelete(row); deleting = null }, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun ScrimCard(onDismiss: () -> Unit, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    BackHandler(onBack = onDismiss)
    Box(Modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onDismiss() } }, contentAlignment = Alignment.BottomCenter) {
        CardColumn(Modifier.padding(12.dp).pointerInput(Unit) { detectTapGestures { } }, spacing = 8.dp, content = content)
    }
}

@Composable
private fun NavRow(glyph: Glyph, label: String, onClick: () -> Unit, highlighted: Boolean = false) {
    val c = Spectra.colors
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp)
            .heightIn(min = 44.dp)
            .background(if (highlighted) c.primary.copy(alpha = 0.12f) else androidx.compose.ui.graphics.Color.Transparent, Spectra.shapes.small)
            .pressable(onClick, Role.Button)
            .padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlyphIcon(glyph, if (highlighted) c.primary else c.ink)
        SText(label, style = Spectra.type.body, color = if (highlighted) c.primary else c.ink)
    }
}

@Composable
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    val c = Spectra.colors
    BasicTextFieldRow(query, onQuery, c)
}

@Composable
private fun BasicTextFieldRow(query: String, onQuery: (String) -> Unit, c: ng.spectra.app.ui.theme.SpectraColors) {
    Row(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 12.dp, bottom = 4.dp).heightIn(min = 44.dp)
            .background(c.ground, Spectra.shapes.pill).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlyphIcon(Glyph.Search, c.inkSoft, size = 18.dp)
        BasicTextField(
            value = query,
            onValueChange = { onQuery(it.take(200)) },
            singleLine = true,
            textStyle = Spectra.type.body.copy(color = c.ink),
            cursorBrush = SolidColor(c.primary),
            modifier = Modifier.weight(1f).semantics { contentDescription = "Search chats" },
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) SText("Search chats", color = c.inkSoft)
                    inner()
                }
            },
        )
    }
}

@Composable
private fun Heading(title: String) {
    SText(title.uppercase(), Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 4.dp), style = Spectra.type.label, color = Spectra.colors.inkSoft)
}

@Composable
private fun Hint(text: String) {
    SText(text, Modifier.padding(horizontal = 20.dp, vertical = 10.dp), style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft)
}

@Composable
private fun ChatRow(row: ChatSummaryDto, selected: Boolean, onOpen: () -> Unit, onMenu: () -> Unit) {
    val c = Spectra.colors
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp)
            .heightIn(min = 44.dp)
            .background(if (selected) c.primary.copy(alpha = 0.12f) else androidx.compose.ui.graphics.Color.Transparent, Spectra.shapes.small)
            .pointerInput(row.id) { detectTapGestures(onTap = { onOpen() }, onLongPress = { onMenu() }) }
            .semantics { contentDescription = "Chat: ${row.title}" }
            .padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SText(row.title, Modifier.weight(1f), style = Spectra.type.body, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (selected) c.primary else c.ink)
        if (row.pinned && !row.main) GlyphIcon(Glyph.Pin, c.inkSoft, size = 14.dp)
        if (row.unread > 0) Box(Modifier.size(8.dp).background(c.primary, CircleShape))
    }
}

@Composable
private fun Footer(name: String, onSettings: () -> Unit) {
    val c = Spectra.colors
    Row(
        Modifier.fillMaxWidth().background(c.ground).padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(36.dp).background(c.primary, CircleShape), contentAlignment = Alignment.Center) {
            SText(name.trim().take(1).uppercase().ifEmpty { "S" }, style = Spectra.type.button, color = c.onPrimary)
        }
        Column(Modifier.weight(1f)) {
            SText(name.trim().ifEmpty { "You" }, style = Spectra.type.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
            SText("Spectra", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        Box(Modifier.size(Space.touch).pressable(onSettings, Role.Button).semantics { contentDescription = "Settings" }, contentAlignment = Alignment.Center) {
            GlyphIcon(Glyph.Gear, c.ink)
        }
    }
}
