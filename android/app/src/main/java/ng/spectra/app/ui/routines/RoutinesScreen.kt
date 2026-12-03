package ng.spectra.app.ui.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.RoutineDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.work.RunStyle

data class RoutinesActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onApprove: (Long) -> Unit = {},
    val onReject: (Long) -> Unit = {},
    val onEnable: (Long) -> Unit = {},
    val onDisable: (Long) -> Unit = {},
    val onRun: (Long) -> Unit = {},
    val onToggleSteps: (Long) -> Unit = {},
    val onAskDelete: (RoutineDto) -> Unit = {},
    val onCancelDelete: () -> Unit = {},
    val onConfirmDelete: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** Where a routine stands, in words. */
fun routineStanding(routine: RoutineDto): String = when (routine.status) {
    "pending" -> "Waiting for your yes. It cannot run until you approve it."
    "disabled" -> "Paused"
    else -> routine.trigger?.label ?: "Runs when you tell her to"
}

/** How it has gone, or nothing when it has never run. */
fun routineHistory(routine: RoutineDto): String? {
    if (routine.runCount <= 0) return null
    val ran = "Ran ${routine.runCount} ${if (routine.runCount == 1) "time" else "times"}, ${routine.successCount} worked"
    val last = routine.lastRun?.let { " · last one ${RunStyle.label(it.state).lowercase()}" } ?: ""
    return ran + last
}

/** Her saved methods: approve a new one, pause one, run one now, or delete one. */
@Composable
fun RoutinesScreen(ui: RoutinesUi, actions: RoutinesActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Routines", CharState.Idle, actions.onBack)
            when (ui) {
                RoutinesUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Finding her routines", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is RoutinesUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is RoutinesUi.Ready -> RoutinesList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun RoutinesList(ui: RoutinesUi.Ready, actions: RoutinesActions) {
    val c = Spectra.colors
    if (ui.items.isEmpty() && ui.error == null) {
        EmptyState("No routines yet", "Teach her something from the Computer screen, or ask her to keep what worked.", state = CharState.Idle)
        return
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "intro") {
            SText("Saved methods she can repeat. A new one waits for your yes before it can run.", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        ui.error?.let { message ->
            item(key = "error") {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spectre(CharState.Oops, 32.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                    TextAction("Dismiss", actions.onDismiss)
                }
            }
        }
        items(ui.items, key = { it.id }) { routine -> RoutineCard(routine, ui, actions) }
    }
}

@Composable
private fun RoutineCard(routine: RoutineDto, ui: RoutinesUi.Ready, actions: RoutinesActions) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(routine.name, style = Spectra.type.heading)
        SText(routineStanding(routine), style = Spectra.type.bodySmall, color = c.inkSoft)
        routineHistory(routine)?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
        val open = routine.id in ui.expanded
        if (routine.steps.isNotEmpty()) {
            TextAction(if (open) "Hide steps" else "Show steps (${routine.steps.size})", { actions.onToggleSteps(routine.id) })
        }
        if (open) {
            routine.steps.forEachIndexed { index, step ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    SText("${index + 1}. ${step.title}", style = Spectra.type.body)
                    SText(step.instruction, style = Spectra.type.bodySmall, color = c.inkSoft)
                }
            }
        }
        if (ui.confirmDelete?.id == routine.id) {
            SText("Delete ${routine.name}? This can't be undone.", style = Spectra.type.bodySmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep it", actions.onCancelDelete, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("Delete", actions.onConfirmDelete, Modifier.weight(1f), enabled = !ui.busy)
            }
        } else {
            when (routine.status) {
                "pending" -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Reject", { actions.onReject(routine.id) }, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
                    SpectraButton("Approve", { actions.onApprove(routine.id) }, Modifier.weight(1f), enabled = !ui.busy)
                }
                "disabled" -> SpectraButton("Turn on", { actions.onEnable(routine.id) }, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
                else -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    SpectraButton("Run now", { actions.onRun(routine.id) }, Modifier.weight(1f), enabled = !ui.busy)
                    TextAction("Pause", { actions.onDisable(routine.id) }, enabled = !ui.busy)
                }
            }
            if (routine.status != "pending") TextAction("Delete", { actions.onAskDelete(routine) }, color = c.needs)
        }
    }
}
