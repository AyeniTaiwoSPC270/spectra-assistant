package ng.spectra.app.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.StepDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class RunDetailActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onGoAhead: () -> Unit = {},
    val onOpenChange: () -> Unit = {},
    val onCloseChange: () -> Unit = {},
    val onNote: (String) -> Unit = {},
    val onChange: () -> Unit = {},
    val onPause: () -> Unit = {},
    val onResume: () -> Unit = {},
    val onAskStop: () -> Unit = {},
    val onCancelStop: () -> Unit = {},
    val onConfirmStop: () -> Unit = {},
    val onOpenWork: () -> Unit = {},
)

@Composable
fun RunDetailScreen(ui: RunDetailUi, actions: RunDetailActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            val avatar = (ui as? RunDetailUi.Ready)?.let { RunStyle.charState(it.run.state, it.canGoAhead) } ?: CharState.Thinking
            ScreenBar("Task", avatar, actions.onBack)
            when (ui) {
                RunDetailUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking it up", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is RunDetailUi.Unreachable -> EmptyState("Cannot show that", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is RunDetailUi.Ready -> Details(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun Details(ui: RunDetailUi.Ready, actions: RunDetailActions) {
    val c = Spectra.colors
    val run = ui.run
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Space.gutter, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Spectre(RunStyle.charState(run.state, ui.canGoAhead), 56.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SText(run.goal, style = Spectra.type.heading)
                SText(
                    listOf(RunStyle.label(run.state, ui.canGoAhead), ui.costLine).joinToString(" · "),
                    style = Spectra.type.label,
                    color = c.inkSoft,
                )
            }
        }
        run.failure?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }

        if (run.plan != null || run.steps.isNotEmpty()) PlanPreview(ui, actions)

        if (ui.waitingOn.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().spectraCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SText("WAITING ON YOU", style = Spectra.type.label, color = c.inkSoft)
                ui.waitingOn.forEach { action -> SText("• ${action.summary}", style = Spectra.type.bodySmall) }
                SpectraButton("Review it", actions.onOpenWork, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }
        }

        run.result?.takeIf { it.isNotBlank() }?.let { result ->
            Column(Modifier.fillMaxWidth().spectraCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SText("WHAT SHE FOUND", style = Spectra.type.label, color = c.inkSoft)
                SText(result, style = Spectra.type.body)
            }
        }

        if (ui.eventCount > 0) SText("${ui.eventCount} things happened along the way.", style = Spectra.type.bodySmall, color = c.inkSoft)

        ui.error?.let { message ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
            }
        }

        Controls(ui, actions)
    }
}

/** The plan in numbered steps, each with its state. While it waits for his yes it carries Go ahead and Change it. */
@Composable
private fun PlanPreview(ui: RunDetailUi.Ready, actions: RunDetailActions) {
    val c = Spectra.colors
    Column(Modifier.fillMaxWidth().spectraCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SText(if (ui.canGoAhead) "THE PLAN, WAITING FOR YOU" else "THE PLAN", style = Spectra.type.label, color = c.inkSoft)
        ui.run.plan?.let { SText(it, style = Spectra.type.body) }
        ui.run.steps.forEach { step -> StepRow(step) }
        if (ui.canGoAhead) {
            if (ui.changing) {
                SpectraTextField(
                    value = ui.note,
                    onValueChange = actions.onNote,
                    label = "What should be different?",
                    placeholder = "Skip the booking, just find options.",
                    singleLine = false,
                    minLines = 2,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Cancel", actions.onCloseChange, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
                    SpectraButton(if (ui.busy) "Sending" else "Send", actions.onChange, Modifier.weight(1f), enabled = !ui.busy)
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Go ahead", actions.onGoAhead, Modifier.weight(1f), enabled = !ui.busy)
                    if (ui.canChange) SpectraButton("Change it", actions.onOpenChange, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
                }
            }
        }
    }
}

@Composable
private fun StepRow(step: StepDto) {
    val c = Spectra.colors
    // A word-free mark per state, and the state is also in the step's own words for a screen reader.
    val mark = when (step.status) {
        "done" -> "✓"
        "active" -> "▶"
        "failed" -> "✕"
        "skipped" -> "–"
        else -> "○"
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
        SText(mark, Modifier.padding(top = 1.dp), style = Spectra.type.body, color = if (step.status == "pending") c.inkSoft else c.ink)
        Column(Modifier.weight(1f)) {
            SText("${step.seq}. ${step.title}", style = Spectra.type.body)
            step.note?.takeIf { it.isNotBlank() }?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
        }
    }
}

@Composable
private fun Controls(ui: RunDetailUi.Ready, actions: RunDetailActions) {
    val c = Spectra.colors
    if (ui.confirmStop) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SText("Stop this task for good? It cannot be picked up again.", style = Spectra.type.bodySmall, color = c.inkSoft)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep going", actions.onCancelStop, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("Stop it", actions.onConfirmStop, Modifier.weight(1f), enabled = !ui.busy)
            }
        }
        return
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ui.canPause) SpectraButton("Pause", actions.onPause, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
        if (ui.canResume) SpectraButton("Resume", actions.onResume, Modifier.weight(1f), enabled = !ui.busy)
        if (ui.canRetry) SpectraButton("Try again", actions.onResume, Modifier.weight(1f), enabled = !ui.busy)
        if (ui.canStop) SpectraButton("Stop", actions.onAskStop, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
    }
}
