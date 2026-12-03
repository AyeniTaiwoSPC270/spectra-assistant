package ng.spectra.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.ui.input.pointer.pointerInput
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import androidx.compose.ui.semantics.Role as SemanticsRole

@Composable
fun NewChannelDialog(
    state: NewChannelViewModel.State,
    onName: (String) -> Unit,
    onChoose: (String?) -> Unit,
    onCreate: () -> Unit,
    onDismiss: () -> Unit,
) {
    // An overlay in the same tree rather than a platform dialog window: a window is its own
    // surface, which Compose's test idling never settles with, and an overlay needs no second one.
    BackHandler(onBack = onDismiss)
    Box(
        Modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onDismiss() } },
        contentAlignment = Alignment.Center,
    ) {
        // Taps on the card itself must not fall through to the scrim and close it.
        NewChannelCard(state, onName, onChoose, onCreate, onDismiss, Modifier.padding(24.dp).imePadding().pointerInput(Unit) { detectTapGestures { } })
    }
}

/** The dialog's content on its own, so it can be drawn and tested without a window. */
@Composable
fun NewChannelCard(
    state: NewChannelViewModel.State,
    onName: (String) -> Unit,
    onChoose: (String?) -> Unit,
    onCreate: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Column(
        // The card is the ground colour so the surface-coloured field, chips and buttons stand out from it.
        modifier.fillMaxWidth().spectraShadow(Spectra.shapes.sheet).background(c.ground, Spectra.shapes.sheet).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        SText("New channel", style = Spectra.type.title)
        SpectraTextField(value = state.name, onValueChange = onName, label = "Name", placeholder = "jobs")
        SText("TEAMMATE", style = Spectra.type.label, color = c.inkSoft)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("None", state.chosen == null) { onChoose(null) }
            state.teammates.forEach { name -> Chip(name, state.chosen == name) { onChoose(name) } }
        }
        state.error?.let { message ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Cancel", onDismiss, Modifier.weight(1f), ButtonKind.Secondary)
            SpectraButton(if (state.busy) "Creating" else "Create", onCreate, Modifier.weight(1f), enabled = !state.busy)
        }
    }
}

@Composable
private fun Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    val c = Spectra.colors
    Box(
        Modifier
            .heightIn(min = Space.touch)
            .pressable(onClick, SemanticsRole.Button)
            .spectraShadow(Spectra.shapes.pill)
            .background(if (selected) c.primary else c.surface, Spectra.shapes.pill)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) { SText(text, style = Spectra.type.button, color = if (selected) c.onPrimary else c.ink) }
}
