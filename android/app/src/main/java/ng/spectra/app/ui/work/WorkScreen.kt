package ng.spectra.app.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.TimelineEntryDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class WorkActions(
    val onBack: () -> Unit = {},
    val onOpenRun: (Long) -> Unit = {},
    val onApprove: (ApprovalDto) -> Unit = {},
    val onReject: (ApprovalDto) -> Unit = {},
    val onRetry: () -> Unit = {},
    val onDismissError: () -> Unit = {},
)

private val Clock = DateTimeFormatter.ofPattern("HH:mm")

@Composable
fun WorkScreen(
    ui: WorkUi,
    actions: WorkActions,
    modifier: Modifier = Modifier,
    zone: ZoneId = ZoneId.systemDefault(),
    /** When given, the screen offers "Activity" beside "Tasks" and shows this in place of the tasks while it is chosen. */
    showActivity: Boolean = false,
    onShowActivity: ((Boolean) -> Unit)? = null,
    activityContent: (@Composable () -> Unit)? = null,
    /** True when this is the Work tab itself: titled "Work" and without a back arrow. */
    topLevel: Boolean = false,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar(
                if (topLevel) "Work" else "Everything",
                if ((ui as? WorkUi.Ready)?.needs?.isNotEmpty() == true) CharState.Needs else CharState.Working,
                if (topLevel) null else actions.onBack,
            )
            if (onShowActivity != null && activityContent != null) {
                Row(Modifier.padding(horizontal = Space.gutter, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceChip("Tasks", !showActivity, { onShowActivity(false) })
                    ChoiceChip("Activity", showActivity, { onShowActivity(true) })
                }
            }
            if (showActivity && activityContent != null) {
                activityContent()
                return@Column
            }
            when (ui) {
                WorkUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking at everything", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is WorkUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is WorkUi.Ready -> ReadyContent(ui, actions, zone)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun ReadyContent(ui: WorkUi.Ready, actions: WorkActions, zone: ZoneId) {
    val c = Spectra.colors
    if (ui.needs.isEmpty() && ui.running.isEmpty() && ui.groups.isEmpty()) {
        EmptyState("Nothing on", "Ask me for something and it will show up here.", state = CharState.Idle)
        return
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (ui.offline) item(key = "offline") { Note("Showing the last I saw. I cannot reach the server just now.") }
        ui.error?.let { message -> item(key = "error") { ErrorNote(message, actions.onDismissError) } }
        if (ui.needs.isNotEmpty()) {
            item(key = "needs-label") { Label("NEEDS YOU") }
            ui.needs.forEach { approval ->
                item(key = "need:${approvalKey(approval)}") {
                    ApprovalCard(
                        approval,
                        busy = approvalKey(approval) in ui.busy,
                        onApprove = { actions.onApprove(approval) },
                        onReject = { actions.onReject(approval) },
                        onOpen = { actions.onOpenRun(approval.runId ?: approval.id) },
                    )
                }
            }
        }
        if (ui.running.isNotEmpty()) {
            item(key = "running-label") { Label("WORKING") }
            ui.running.forEach { run -> item(key = "run:${run.id}") { RunCard(run, onClick = { actions.onOpenRun(run.id) }) } }
        }
        ui.groups.forEach { group ->
            item(key = "label:${group.title}") { Label(group.title.uppercase()) }
            group.entries.forEach { entry ->
                item(key = "entry:${entry.id}") { TimelineRow(entry, zone, onOpenRun = actions.onOpenRun) }
            }
        }
        item(key = "spend") { SText(ui.spend, Modifier.padding(start = 4.dp, top = 4.dp), style = Spectra.type.label, color = c.inkSoft) }
    }
}

@Composable
private fun Label(text: String) {
    SText(text, Modifier.padding(start = 4.dp, top = 6.dp), style = Spectra.type.label, color = Spectra.colors.inkSoft)
}

@Composable
private fun Note(text: String) {
    SText(text, Modifier.fillMaxWidth().padding(horizontal = 4.dp), style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft)
}

@Composable
private fun ErrorNote(message: String, onDismiss: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Spectre(CharState.Oops, 32.dp)
        SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
        SText("Dismiss", Modifier.heightIn(min = 48.dp).pressable(onDismiss, Role.Button).padding(8.dp), style = Spectra.type.button)
    }
}

/** One line of the timeline: a task (tap to open it) or something she said. */
@Composable
private fun TimelineRow(entry: TimelineEntryDto, zone: ZoneId, onOpenRun: (Long) -> Unit) {
    val c = Spectra.colors
    val time = Clock.format(Instant.ofEpochMilli(entry.ts).atZone(zone))
    val isRun = entry.type == "run" && entry.runId != null
    val tap = if (isRun) Modifier.pressable({ onOpenRun(entry.runId!!) }, Role.Button) else Modifier
    Row(
        Modifier.fillMaxWidth().then(tap).heightIn(min = 48.dp).padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Spectre(if (isRun) RunStyle.charState(entry.state.orEmpty()) else if (entry.urgent) CharState.Needs else CharState.Idle, 28.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (isRun) {
                SText(entry.goal.orEmpty(), style = Spectra.type.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val steps = if (entry.stepsTotal > 0) "${entry.stepsDone} of ${entry.stepsTotal} steps" else null
                val line = listOfNotNull(RunStyle.label(entry.state.orEmpty()), steps, entry.costUsd?.let { Money.usd(it) }).joinToString(" · ")
                SText(line, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
                entry.summary?.takeIf { it.isNotBlank() }?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis) }
            } else {
                SText(entry.text.orEmpty(), style = Spectra.type.body, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
        SText(time, style = Spectra.type.label, color = c.inkSoft)
    }
}
