package ng.spectra.app.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.components.spectraShadow
import ng.spectra.app.ui.theme.Spectra

/** One task as a live card: her face in its state, the goal, how far it has got, and the step it is on. */
@Composable
fun RunCard(run: RunCardDto, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val label = RunStyle.label(run.state, run.waitingForPlan)
    val steps = if (run.stepsTotal > 0) "${run.stepsDone} of ${run.stepsTotal} steps" else null
    val progress = if (run.stepsTotal > 0) run.stepsDone.toFloat() / run.stepsTotal else null
    Row(
        modifier
            .fillMaxWidth()
            .spectraCard()
            .pressable(onClick, Role.Button)
            .padding(14.dp)
            .semantics(mergeDescendants = true) { contentDescription = "Task: ${run.goal}. $label.${steps?.let { " $it." } ?: ""}" },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spectre(RunStyle.charState(run.state, run.waitingForPlan), 44.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            SText(run.goal, style = Spectra.type.heading, maxLines = 2, overflow = TextOverflow.Ellipsis)
            SText(
                listOfNotNull(label, steps, run.current).joinToString(" · "),
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            progress?.let { ProgressBar(it) }
        }
    }
}

@Composable
fun ProgressBar(fraction: Float, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxWidth().height(6.dp).background(c.ground, Spectra.shapes.pill)) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).fillMaxHeight().background(c.primary, Spectra.shapes.pill))
    }
}

/** A small tappable chip under a chat reply that started a task, so the task is one tap away from the words about it. */
@Composable
fun RunChip(runId: Long, run: RunCardDto?, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val label = run?.let { RunStyle.label(it.state, it.waitingForPlan) }
    val progress = run?.takeIf { it.stepsTotal > 0 }?.let { it.stepsDone.toFloat() / it.stepsTotal }
    val steps = run?.takeIf { it.stepsTotal > 0 }?.let { "${it.stepsDone} of ${it.stepsTotal} steps" }
    // A small card, not a pill: the status, what the task is, and how far it has got, one tap from the whole task.
    Row(
        modifier
            .pressable(onClick, Role.Button)
            .spectraShadow(Spectra.shapes.card)
            .background(c.surface, Spectra.shapes.card)
            .padding(12.dp)
            .semantics(mergeDescendants = true) {
                contentDescription = "Task number $runId${label?.let { ", $it" } ?: ""}${steps?.let { ", $it" } ?: ""}. Open it."
            },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spectre(RunStyle.charState(run?.state ?: "", run?.waitingForPlan == true), 28.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            SText(listOfNotNull("Task #$runId", label).joinToString(" · "), style = Spectra.type.bodySmall, color = c.inkSoft)
            run?.goal?.let { SText(it, style = Spectra.type.body, maxLines = 2, overflow = TextOverflow.Ellipsis) }
            progress?.let { ProgressBar(it) }
            steps?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
        }
    }
}
