package ng.spectra.app.ui.chat

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import ng.spectra.app.data.ChatMessage
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.ui.voice.LiveVoiceOverlay
import ng.spectra.app.ui.voice.VoiceInputViewModel
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

@Composable
fun ChatScreen(
    ui: ChatUi,
    onText: (String) -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    onRetry: (String) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    runs: Map<Long, RunCardDto> = emptyMap(),
    onOpenRun: (Long) -> Unit = {},
    voice: VoiceInputViewModel.State? = null,
    onMic: () -> Unit = {},
    onStopLive: () -> Unit = {},
    attach: AttachUi? = null,
    attachActions: AttachActions = AttachActions(),
    /** When set, the bar's left button opens the drawer instead of going back. */
    onMenu: (() -> Unit)? = null,
    /** The model chosen for his messages, shown under the box; null hides the picker (a phone that has none). */
    modelPick: ModelPickUi? = null,
    modelActions: ModelPickActions = ModelPickActions(),
) {
    // The message being held, whose menu is open.
    var menu by remember { mutableStateOf<ChatMessage?>(null) }
    Box(modifier.fillMaxSize().background(Spectra.colors.ground)) {
    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
        SpectrumBar()
        ChatTopBar(ui, onBack, onMenu)
        if (ui.incognito) {
            SText(
                "Incognito. Not saved to your history or memory.",
                Modifier.fillMaxWidth().background(Spectra.colors.primary.copy(alpha = 0.12f)).padding(horizontal = Space.gutter, vertical = 6.dp),
                style = Spectra.type.bodySmall,
                color = Spectra.colors.primary,
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                ui.incognito && ui.loadFailed && ui.messages.isEmpty() ->
                    EmptyState("This chat ended", "Incognito chats are dropped when the server restarts or after two idle hours. Start a new one from the menu.", Modifier.align(Alignment.Center), CharState.Asleep)
                ui.loadFailed && ui.messages.isEmpty() ->
                    EmptyState("No signal", Lines.unreachable(FailureKind.Unreachable), Modifier.align(Alignment.Center), CharState.Oops)
                ui.loading -> Spectre(CharState.Thinking, 96.dp, Modifier.align(Alignment.Center))
                ui.messages.isEmpty() ->
                    EmptyState("Say something", "Ask me anything, or tell me what to do.", Modifier.align(Alignment.Center), CharState.Idle)
                else -> LazyColumn(
                    Modifier.fillMaxSize(),
                    reverseLayout = true,
                    contentPadding = PaddingValues(Space.gutter),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // The list is reversed, so the first item sits at the bottom: what she is doing right now.
                    if (ui.waiting) item(key = "progress") { ProgressLine(ui.progress ?: "Thinking") }
                    items(ui.messages.asReversed(), key = { it.key }) { message ->
                        MessageBubble(message, ui.teammate, onRetry = { onRetry(message.key) }, runs = runs, onOpenRun = onOpenRun, reveal = message.key == ui.reveal, onLongPress = { menu = message })
                    }
                }
            }
        }
        Composer(ui, onText, onSend, onStop, voice, onMic, attach, attachActions, modelPick, modelActions)
    }
    voice?.live?.let { LiveVoiceOverlay(it, onStopLive, Modifier.statusBarsPadding()) }
    if (attach?.menuOpen == true) AttachMenu(attachActions)
    if (modelPick?.open == true) ModelPicker(modelPick, modelActions.onSelect, modelActions.onEffort, modelActions.onClose)
    menu?.let { held -> MessageMenu(menuContent(held), onDismiss = { menu = null }) }
    }
}

@Composable
private fun ChatTopBar(ui: ChatUi, onBack: () -> Unit, onMenu: (() -> Unit)?) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onMenu != null) {
            Box(
                Modifier.size(Space.touch).pressable(onMenu, SemanticsRole.Button).semantics { contentDescription = "Open menu" },
                contentAlignment = Alignment.Center,
            ) { ng.spectra.app.ui.chats.GlyphIcon(ng.spectra.app.ui.chats.Glyph.Menu, Spectra.colors.ink) }
        } else if (ui.canGoBack) {
            Box(
                Modifier.size(Space.touch).pressable(onBack, SemanticsRole.Button).semantics { contentDescription = "Back" },
                contentAlignment = Alignment.Center,
            ) { BackChevron() }
        }
        SText(ui.title, Modifier.weight(1f), style = Spectra.type.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spectre(ui.avatar, 40.dp)
    }
}

@Composable
private fun BackChevron() {
    val ink = Spectra.colors.ink
    Canvas(Modifier.size(24.dp)) {
        val s = size.width / 24f
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            drawPath(CHEVRON, ink, style = Stroke(width = 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

private val CHEVRON = Silhouettes.parse("M15 5L8 12L15 19")

@Composable
private fun Composer(
    ui: ChatUi,
    onText: (String) -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    voice: VoiceInputViewModel.State?,
    onMic: () -> Unit,
    attach: AttachUi?,
    attachActions: AttachActions,
    modelPick: ModelPickUi?,
    modelActions: ModelPickActions,
) {
    val c = Spectra.colors
    Column(Modifier.fillMaxWidth().background(c.ground)) {
    voice?.message?.let { SText(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp), style = Spectra.type.bodySmall, color = c.inkSoft) }
    attach?.let { AttachBar(it, attachActions, Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp)) }
    Column(
        // The bar is the ground colour so the surface-coloured box stands out from it.
        Modifier.fillMaxWidth().background(c.ground).navigationBarsPadding().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 4.dp),
    ) {
        Column(Modifier.fillMaxWidth().spectraCard(Spectra.shapes.card).padding(start = 16.dp, end = 10.dp, top = 8.dp, bottom = 8.dp)) {
            BasicTextField(
                value = ui.composer,
                onValueChange = onText,
                maxLines = 6,
                textStyle = Spectra.type.body.copy(color = c.ink),
                cursorBrush = SolidColor(c.primary),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Message" },
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 10.dp), contentAlignment = Alignment.CenterStart) {
                        if (ui.composer.isEmpty()) SText("How can I help you today?", color = c.inkSoft)
                        inner()
                    }
                },
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (attach != null) {
                    Box(
                        Modifier.size(Space.touch).pressable(attachActions.onOpenMenu, SemanticsRole.Button).semantics { contentDescription = "Add" },
                        contentAlignment = Alignment.Center,
                    ) { ng.spectra.app.ui.chats.GlyphIcon(ng.spectra.app.ui.chats.Glyph.Plus, c.inkSoft) }
                }
                Box(Modifier.weight(1f))
                voice?.let { SpectraButton(micLabel(it), onMic, kind = ButtonKind.Secondary, enabled = !it.transcribing) }
                if (ui.waiting) SpectraButton("Stop", onStop, kind = ButtonKind.Secondary)
                // A picture or file can go with no words at all; a voice note being recorded cannot go yet.
                val canSend = (ui.canSend || attach?.attachment != null) && attach?.sending != true && attach?.recording != true
                SpectraButton("Send", onSend, enabled = canSend)
            }
        }
        if (modelPick != null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { ModelChip(modelPick, modelActions.onOpen) }
        }
    }
    }
}

private fun micLabel(voice: VoiceInputViewModel.State) = when {
    voice.transcribing -> "Writing"
    voice.recording -> "Done"
    voice.mode == VoiceMode.Live -> "Live"
    else -> "Talk"
}
