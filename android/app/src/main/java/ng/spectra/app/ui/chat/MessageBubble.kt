package ng.spectra.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.Role
import ng.spectra.app.data.SendState
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.work.RunChip
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

private val MineShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 6.dp, bottomStart = 20.dp)
private val TheirsShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 6.dp)

/** Spec section 7: his bubbles in the primary colour, hers on the surface beside a small Spectra, a teammate's beside their blob and name. */
@Composable
fun MessageBubble(
    message: ChatMessage,
    teammate: TeammateModel?,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    runs: Map<Long, RunCardDto> = emptyMap(),
    onOpenRun: (Long) -> Unit = {},
    reveal: Boolean = false,
    /** Holding a message opens its menu: share, copy, save. */
    onLongPress: (() -> Unit)? = null,
) {
    val chip: (@Composable () -> Unit)? = message.runId?.let { id -> { RunChip(id, runs[id], onClick = { onOpenRun(id) }) } }
    when (message.role) {
        Role.Me -> MyBubble(message, onRetry, modifier, onLongPress)
        Role.Spectra -> TheirBubble(message.text, null, modifier, chip, reveal.takeIf { it }?.let { message.key }, onLongPress) { Spectre(CharState.Idle, 28.dp) }
        Role.Teammate -> TheirBubble(message.text, message.author, modifier, chip, reveal.takeIf { it }?.let { message.key }, onLongPress) {
            if (teammate != null) Blob(teammate.shape, teammate.hue, teammate.name, CharState.Idle, 28.dp) else Spectre(CharState.Idle, 28.dp)
        }
    }
}

/** Holding it asks for the menu. Nothing changes for a bubble that has no menu. */
private fun Modifier.holdForMenu(onLongPress: (() -> Unit)?): Modifier =
    if (onLongPress == null) this else pointerInput(Unit) { detectTapGestures(onLongPress = { onLongPress() }) }

@Composable
private fun MyBubble(message: ChatMessage, onRetry: () -> Unit, modifier: Modifier, onLongPress: (() -> Unit)?) {
    val c = Spectra.colors
    // What he attached is a card, and the wrapper the server composed for her is not shown to him.
    val shown = UserMessage.parse(message.text)
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (shown.text.isNotEmpty() || shown.files.isEmpty()) {
            SText(
                shown.text,
                Modifier
                    .widthIn(max = 300.dp)
                    .alpha(if (message.state == SendState.Sending) 0.6f else 1f)
                    .background(c.primary, MineShape)
                    .holdForMenu(onLongPress)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                color = c.onPrimary,
            )
        }
        val save = LocalFileSaver.current
        shown.files.forEach { ReplyFile(it, save, Modifier.holdForMenu(onLongPress)) }
        when (message.state) {
            SendState.Sending -> SText("SENDING", style = Spectra.type.label, color = c.inkSoft)
            // The words and a stuck face say it did not go; colour is never the only signal.
            SendState.Failed -> Row(
                Modifier.pressable(onRetry, SemanticsRole.Button).heightIn(min = Space.touch),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spectre(CharState.Oops, 22.dp)
                SText("Not sent. Tap to retry", style = Spectra.type.bodySmall, color = c.ink)
            }
            SendState.Sent -> Unit
        }
    }
}

@Composable
private fun TheirBubble(
    text: String,
    author: String?,
    modifier: Modifier,
    chip: (@Composable () -> Unit)?,
    revealKey: String?,
    onLongPress: (() -> Unit)?,
    avatar: @Composable () -> Unit,
) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        avatar()
        Column(Modifier.widthIn(max = 280.dp).holdForMenu(onLongPress), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            if (author != null) SText(author.uppercase(), style = Spectra.type.label, color = Spectra.colors.inkSoft)
            val parts = ChatPictures.split(text)
            if (parts.text.isNotEmpty() || (parts.pictures.isEmpty() && parts.files.isEmpty())) TypedText(parts.text, revealKey, Modifier.spectraCard(TheirsShape).padding(horizontal = 14.dp, vertical = 10.dp))
            parts.pictures.forEach { ReplyPicture(it) }
            val save = LocalFileSaver.current
            parts.files.forEach { ReplyFile(it, save) }
            chip?.invoke()
        }
    }
}
