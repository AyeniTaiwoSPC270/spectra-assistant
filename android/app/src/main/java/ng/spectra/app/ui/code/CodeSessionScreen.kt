package ng.spectra.app.ui.code

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.CodeApprovalDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class CodeSessionActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onStop: () -> Unit = {},
    val onMode: () -> Unit = {},
    val onDecide: (Long, Boolean) -> Unit = { _, _ -> },
    val onDiff: () -> Unit = {},
    val onCloseDiff: () -> Unit = {},
    val onDismissError: () -> Unit = {},
)

/** One session: what it is doing, what it needs from him, and what it changed. */
@Composable
fun CodeSessionScreen(ui: CodeSessionUi, actions: CodeSessionActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            val ready = ui as? CodeSessionUi.Ready
            ScreenBar(ready?.detail?.repo ?: "Code", ready?.let { CodeStyle.charState(it.detail.status, it.detail.verifyState) } ?: CharState.Idle, actions.onBack)
            when (ui) {
                CodeSessionUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Opening the session", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is CodeSessionUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is CodeSessionUi.Ready -> if (ui.diffOpen) DiffView(ui, actions) else SessionContent(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun SessionContent(ui: CodeSessionUi.Ready, actions: CodeSessionActions) {
    val c = Spectra.colors
    val detail = ui.detail
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ui.error?.let { message ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                TextAction("Dismiss", actions.onDismissError)
            }
        }
        CardColumn(spacing = 6.dp) {
            SText(CodeStyle.label(detail.status, detail.verifyState), style = Spectra.type.heading, color = CodeStyle.tone(detail.status, detail.verifyState, c))
            if (detail.status == "done" && detail.verifyState == "unverified") {
                SText("She changed things and did not get a passing test or build afterwards, so this is not checked.", style = Spectra.type.bodySmall, color = c.needs)
            }
            detail.goal?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                ChoiceChip(CodeStyle.modeLabel(detail.mode), selected = false, onClick = actions.onMode)
                if (ui.running) SpectraButton("Stop", actions.onStop, kind = ButtonKind.Secondary, enabled = !ui.busy)
            }
            SText("A mode change applies from her next turn.", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        detail.approvals.forEach { approval -> ApprovalCard(approval, ui.busy, actions.onDecide) }
        if (detail.todos.isNotEmpty()) {
            CardColumn(spacing = 4.dp) {
                SText("CHECKLIST", style = Spectra.type.label, color = c.inkSoft)
                detail.todos.forEach { todo ->
                    val mark = when (todo.state) { "done" -> "[x]"; "active" -> "[>]"; else -> "[ ]" }
                    SText("$mark ${todo.text}", style = Spectra.type.bodySmall)
                }
            }
        }
        detail.resultText?.takeIf { it.isNotBlank() }?.let { said ->
            CardColumn(spacing = 4.dp) {
                SText("WHAT SHE SAID", style = Spectra.type.label, color = c.inkSoft)
                SText(said, style = Spectra.type.bodySmall)
            }
        }
        CardColumn(spacing = 4.dp) {
            SText("WHAT SHE DID", style = Spectra.type.label, color = c.inkSoft)
            if (detail.events.isEmpty()) SText("Nothing yet.", style = Spectra.type.bodySmall, color = c.inkSoft)
            detail.events.takeLast(30).forEach { event ->
                SText(CodeStyle.eventLine(event.kind, event.tool, event.verdict, event.resultCode), style = Spectra.type.bodySmall)
            }
        }
        SpectraButton("See what changed", actions.onDiff, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
    }
}

@Composable
private fun ApprovalCard(approval: CodeApprovalDto, busy: Boolean, onDecide: (Long, Boolean) -> Unit) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText("SHE IS ASKING", style = Spectra.type.label, color = c.needs)
        SText(approval.label?.takeIf { it.isNotBlank() } ?: approval.tool.replace('_', ' '), style = Spectra.type.heading)
        SText("It waits for you. If nobody answers, it is refused.", style = Spectra.type.bodySmall, color = c.inkSoft)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Allow", { onDecide(approval.id, true) }, Modifier.weight(1f), enabled = !busy)
            SpectraButton("Deny", { onDecide(approval.id, false) }, Modifier.weight(1f), ButtonKind.Secondary, enabled = !busy)
        }
    }
}

@Composable
private fun DiffView(ui: CodeSessionUi.Ready, actions: CodeSessionActions) {
    val c = Spectra.colors
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val diff = ui.diff
        when {
            diff == null -> SText(if (ui.busy) "Reading the changes" else "I could not read the changes.", color = c.inkSoft)
            diff.files == 0 -> SText("No changes against the last commit.", color = c.inkSoft)
            else -> {
                SText("${diff.files} file(s), +${diff.added} -${diff.removed}", style = Spectra.type.heading)
                SText(diff.diff, Modifier.fillMaxWidth().background(c.surface, Spectra.shapes.small).padding(12.dp), style = Spectra.type.bodySmall)
                if (diff.truncated) SText("Only the first part is shown.", style = Spectra.type.bodySmall, color = c.inkSoft)
            }
        }
        SpectraButton("Back to the session", actions.onCloseDiff, Modifier.fillMaxWidth(), ButtonKind.Secondary)
    }
}
