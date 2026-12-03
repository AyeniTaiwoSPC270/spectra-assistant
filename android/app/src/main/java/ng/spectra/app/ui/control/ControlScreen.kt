package ng.spectra.app.ui.control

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
import ng.spectra.app.data.ResetCounts
import ng.spectra.app.data.RuleDto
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

data class ControlActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onMode: (String, String) -> Unit = { _, _ -> },
    val onAskReset: (String) -> Unit = {},
    val onCancelReset: () -> Unit = {},
    val onConfirmReset: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** The lines of what a reset would remove, only for what there is; "nothing" when there is nothing. */
fun resetLines(counts: ResetCounts): List<String> {
    fun line(n: Int, one: String, many: String) = if (n > 0) "$n ${if (n == 1) one else many}" else null
    return listOfNotNull(
        line(counts.memories, "thing she remembers", "things she remembers"),
        line(counts.lessons, "lesson she learned", "lessons she learned"),
        line(counts.profile, "line of what she knows about you", "lines of what she knows about you"),
        line(counts.routines, "routine", "routines"),
        line(counts.watchers, "watcher", "watchers"),
        line(counts.grants, "permission she was given for a task", "permissions she was given for tasks"),
        line(counts.rules, "rule you set", "rules you set"),
        line(counts.ceilings, "app limit you set", "app limits you set"),
        line(counts.feed, "idea", "ideas"),
    )
}

/** What she may do without asking, per kind of action, and the two ways to start over. */
@Composable
fun ControlScreen(ui: ControlUi, actions: ControlActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Control", CharState.Idle, actions.onBack)
            when (ui) {
                ControlUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Reading your rules", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is ControlUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is ControlUi.Ready -> ControlList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun ControlList(ui: ControlUi.Ready, actions: ControlActions) {
    val c = Spectra.colors
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "scope") {
            SText(
                "Choose what she may do on her own. " + ui.scope,
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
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
        ui.notice?.let { message -> item(key = "notice") { SText(message, style = Spectra.type.bodySmall) } }
        items(ui.rules, key = { it.id }) { rule -> RuleCard(rule, busy = ui.busy, onMode = { actions.onMode(rule.id, it) }) }
        item(key = "reset") { StartOver(ui, actions) }
    }
}

@Composable
private fun RuleCard(rule: RuleDto, busy: Boolean, onMode: (String) -> Unit) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(rule.label, style = Spectra.type.heading)
        if (!rule.fixed) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // A row that can never be loosened does not offer the choice at all.
                if (rule.canFree) ChoiceChip("Act freely", rule.mode == "free", { if (!busy) onMode("free") })
                ChoiceChip("Ask first", rule.mode == "ask", { if (!busy) onMode("ask") })
                ChoiceChip("Hand off", rule.mode == "handoff", { if (!busy) onMode("handoff") })
            }
        }
        rule.note?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
    }
}

@Composable
private fun StartOver(ui: ControlUi.Ready, actions: ControlActions) {
    val c = Spectra.colors
    CardColumn(spacing = 10.dp) {
        SText("START OVER", style = Spectra.type.label, color = c.inkSoft)
        val confirm = ui.reset as? ResetFlow.Confirm
        if (confirm == null) {
            SText("Your chats, files, Library, pairing, connections and team always stay.", style = Spectra.type.bodySmall, color = c.inkSoft)
            SpectraButton("Forget what she's learned", { actions.onAskReset(ResetLevel.Memory) }, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
            SpectraButton("Reset everything", { actions.onAskReset(ResetLevel.Everything) }, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
        } else {
            val everything = confirm.level == ResetLevel.Everything
            SText(if (everything) "Reset everything she learned and set up?" else "Forget what she's learned?", style = Spectra.type.heading)
            val lines = resetLines(confirm.counts)
            if (lines.isEmpty()) SText("There is nothing to remove.") else lines.forEach { SText("• $it") }
            SText(
                "This can't be undone. Your chats, files, Library, pairing, connections and team stay.",
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep it all", actions.onCancelReset, Modifier.weight(1f), ButtonKind.Secondary, enabled = !ui.busy)
                SpectraButton(if (everything) "Yes, reset" else "Yes, forget", actions.onConfirmReset, Modifier.weight(1f), enabled = !ui.busy)
            }
        }
    }
}
