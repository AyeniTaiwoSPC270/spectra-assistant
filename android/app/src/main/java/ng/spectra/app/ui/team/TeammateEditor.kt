package ng.spectra.app.ui.team

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Spectra

private const val Looks = 5

/**
 * The editor as an overlay in the same tree rather than a platform dialog window: a window is its
 * own surface, which Compose's test idling never settles with, and an overlay needs no second one.
 */
@Composable
fun TeammateEditor(state: TeamUi.Ready, editor: Editor, actions: TeamActions) {
    BackHandler(onBack = actions.onDismiss)
    Box(
        Modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { actions.onDismiss() } },
        contentAlignment = Alignment.Center,
    ) {
        // Taps on the card itself must not fall through to the scrim and close it.
        TeammateEditorCard(state, editor, actions, Modifier.padding(24.dp).imePadding().pointerInput(Unit) { detectTapGestures { } })
    }
}

/** The card on its own, so it can be drawn and tested without the overlay. */
@Composable
fun TeammateEditorCard(state: TeamUi.Ready, editor: Editor, actions: TeamActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    // The fields scroll; Save and Cancel stay pinned under them so the way out is always in reach.
    Column(
        modifier
            .fillMaxWidth()
            .heightIn(max = 720.dp)
            .spectraShadow(Spectra.shapes.sheet)
            .background(c.ground, Spectra.shapes.sheet)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            EditorFields(state, editor, actions)
        }
        state.error?.let { message ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Cancel", actions.onDismiss, Modifier.weight(1f), ButtonKind.Secondary)
            SpectraButton(if (state.busy) "Saving" else "Save", actions.onSave, Modifier.weight(1f), enabled = !state.busy)
        }
    }
}

@Composable
private fun EditorFields(state: TeamUi.Ready, editor: Editor, actions: TeamActions) {
    val c = Spectra.colors
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SText(editor.editing ?: "New teammate", style = Spectra.type.title)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Blob(editor.shape, editor.hue, editor.name.ifBlank { "New teammate" }, CharState.Idle, 64.dp)
            SpectraTextField(
                value = editor.name,
                onValueChange = actions.onName,
                label = "Name",
                modifier = Modifier.weight(1f),
                placeholder = "researcher",
                enabled = editor.editing == null,
            )
        }
        SpectraTextField(
            value = editor.role,
            onValueChange = actions.onRole,
            label = "What they are for",
            placeholder = "Finds suppliers and compares their prices.",
            singleLine = false,
            minLines = 3,
        )
        SText("WHAT THEY MAY USE", style = Spectra.type.label, color = c.inkSoft)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            state.groups.forEach { group -> ChoiceChip(group, group in editor.tools, { actions.onTool(group) }) }
        }
        SText("LOOK", style = Spectra.type.label, color = c.inkSoft)
        LookPicker(editor.shape, editor.hue, actions.onShape, actions.onHue)
        editor.editing?.let { name -> LetGo(name, state.confirmDrop == name, actions) }
    }
}

/** Five shapes down, five colours across; every cell is a real teammate drawn the way they will look. */
@Composable
private fun LookPicker(shape: Int, hue: Int, onShape: (Int) -> Unit, onHue: (Int) -> Unit) {
    val c = Spectra.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        repeat(Looks) { s ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                repeat(Looks) { h ->
                    val on = s == shape && h == hue
                    Box(
                        Modifier
                            .size(52.dp)
                            .pressable({
                                onShape(s)
                                onHue(h)
                            }, Role.RadioButton)
                            .then(if (on) Modifier.border(3.dp, c.ink, CircleShape) else Modifier)
                            .clearAndSetSemantics {
                                contentDescription = "Shape ${s + 1}, colour ${h + 1}"
                                selected = on
                            },
                        contentAlignment = Alignment.Center,
                    ) { Blob(s, h, "", CharState.Idle, 40.dp) }
                }
            }
        }
    }
}

@Composable
private fun LetGo(name: String, confirming: Boolean, actions: TeamActions) {
    val c = Spectra.colors
    if (confirming) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SText("$name keeps no notes once they go. Sure?", style = Spectra.type.bodySmall, color = c.inkSoft)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep $name", actions.onCancelDrop, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("Let go", actions.onConfirmDrop, Modifier.weight(1f))
            }
        }
    } else {
        SText(
            "Let $name go",
            Modifier.fillMaxWidth().heightIn(min = 48.dp).pressable({ actions.onAskDrop(name) }, Role.Button).padding(vertical = 12.dp),
            style = Spectra.type.button,
            color = c.inkSoft,
        )
    }
}
