package ng.spectra.app.ui.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.chat.ModelChip
import ng.spectra.app.ui.chat.ModelPickActions
import ng.spectra.app.ui.chat.ModelPicker
import ng.spectra.app.ui.chat.ModelPickUi
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

const val IncognitoLine = "Incognito. Not saved to your history or memory."

/**
 * The screen the app opens on: a greeting and a big message box. Nothing exists on the server until the first
 * message is sent, so opening the app and leaving makes no empty chats. The ghost switches this chat to incognito.
 */
@Composable
fun NewChatScreen(
    greeting: String,
    incognito: Boolean,
    busy: Boolean,
    notice: String?,
    onToggleIncognito: () -> Unit,
    onMenu: () -> Unit,
    onSend: (String) -> Unit,
    modifier: Modifier = Modifier,
    modelPick: ModelPickUi? = null,
    modelActions: ModelPickActions = ModelPickActions(),
) {
    val c = Spectra.colors
    var text by rememberSaveable { mutableStateOf("") }
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            SpectrumBar()
            Row(
                Modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(Space.touch).pressable(onMenu, Role.Button).semantics { contentDescription = "Open menu" }, contentAlignment = Alignment.Center) {
                    GlyphIcon(Glyph.Menu, c.ink)
                }
                Box(Modifier.weight(1f))
                Box(
                    Modifier
                        .size(Space.touch)
                        .pressable(onToggleIncognito, Role.Switch)
                        .semantics {
                            contentDescription = if (incognito) "Incognito on" else "Incognito off"
                            selected = incognito
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    GlyphIcon(Glyph.Ghost, if (incognito) c.primary else c.inkSoft, size = 26.dp)
                }
            }
            Column(
                Modifier.weight(1f).fillMaxWidth().padding(horizontal = Space.gutter),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Spectre(if (incognito) CharState.Asleep else CharState.Idle, 88.dp)
                SText(
                    greeting,
                    Modifier.padding(top = 12.dp, bottom = 6.dp),
                    style = Spectra.type.display.copy(fontSize = 30.sp, lineHeight = 34.sp),
                    textAlign = TextAlign.Center,
                )
                SText(
                    if (incognito) IncognitoLine else "What can I do for you?",
                    Modifier.padding(bottom = 20.dp),
                    style = Spectra.type.bodySmall,
                    color = if (incognito) c.primary else c.inkSoft,
                    textAlign = TextAlign.Center,
                )
                Row(
                    Modifier.fillMaxWidth().spectraCard(Spectra.shapes.card).padding(start = 18.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.Bottom,
                ) {
                    BasicTextField(
                        value = text,
                        onValueChange = { text = it },
                        maxLines = 6,
                        textStyle = Spectra.type.body.copy(color = c.ink),
                        cursorBrush = SolidColor(c.primary),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.weight(1f).padding(vertical = 10.dp).semantics { contentDescription = "Message" },
                        decorationBox = { inner ->
                            Box(contentAlignment = Alignment.CenterStart) {
                                if (text.isEmpty()) SText(if (incognito) "Ask something that stays here" else "Message Spectra", color = c.inkSoft)
                                inner()
                            }
                        },
                    )
                    SpectraButton("Send", { onSend(text.trim()) }, enabled = text.isNotBlank() && !busy)
                }
                if (modelPick != null) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { ModelChip(modelPick, modelActions.onOpen) }
                }
                notice?.let { SText(it, Modifier.padding(top = 10.dp), style = Spectra.type.bodySmall, color = c.needs, textAlign = TextAlign.Center) }
            }
            Box(Modifier.navigationBarsPadding().size(12.dp))
        }
        if (modelPick?.open == true) ModelPicker(modelPick, modelActions.onSelect, modelActions.onEffort, modelActions.onClose)
    }
}
