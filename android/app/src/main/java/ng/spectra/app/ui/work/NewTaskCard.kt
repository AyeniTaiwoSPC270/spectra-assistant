package ng.spectra.app.ui.work

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Spectra

/** An overlay in the same tree rather than a platform dialog window, like the other cards. */
@Composable
fun NewTaskDialog(state: NewTaskViewModel.State, onGoal: (String) -> Unit, onPlansFirst: (Boolean) -> Unit, onStart: () -> Unit, onDismiss: () -> Unit) {
    BackHandler(onBack = onDismiss)
    Box(
        Modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onDismiss() } },
        contentAlignment = Alignment.Center,
    ) {
        NewTaskCard(state, onGoal, onPlansFirst, onStart, onDismiss, Modifier.padding(24.dp).imePadding().pointerInput(Unit) { detectTapGestures { } })
    }
}

@Composable
fun NewTaskCard(
    state: NewTaskViewModel.State,
    onGoal: (String) -> Unit,
    onPlansFirst: (Boolean) -> Unit,
    onStart: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Column(
        modifier.fillMaxWidth().spectraShadow(Spectra.shapes.sheet).background(c.ground, Spectra.shapes.sheet).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        SText("New task", style = Spectra.type.title)
        SpectraTextField(
            value = state.goal,
            onValueChange = onGoal,
            label = "What should she get done?",
            placeholder = "Find three suppliers and compare their prices.",
            singleLine = false,
            minLines = 3,
        )
        ChoiceChip("Show me the plan first", state.plansFirst, { onPlansFirst(!state.plansFirst) })
        SText(
            if (state.plansFirst) "She will plan it and wait for your go-ahead before doing anything." else "She will start straight away. Anything that sends or changes something still asks you first.",
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
        state.error?.let { message ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Cancel", onDismiss, Modifier.weight(1f), ButtonKind.Secondary)
            SpectraButton(if (state.busy) "Starting" else "Start", onStart, Modifier.weight(1f), enabled = !state.busy)
        }
    }
}
