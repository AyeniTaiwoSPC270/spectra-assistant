package ng.spectra.app.ui.agent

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
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class AgentActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onPersona: (String) -> Unit = {},
    val onSavePersona: () -> Unit = {},
    val onInstruction: (String) -> Unit = {},
    val onAddInstruction: () -> Unit = {},
    val onDropInstruction: (Long) -> Unit = {},
    val onOpenMemory: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** The line about the nickname: shown, never edited, because she chose it. */
fun nicknameLine(nickname: String?): String =
    if (nickname.isNullOrBlank()) "She has not picked a name for you yet."
    else "She calls you $nickname. She chose it, so ask her in chat if you want it changed."

private fun count(n: Int) = "%,d".format(n)

/** Her personality and the standing instructions he has given her. */
@Composable
fun AgentScreen(ui: AgentUi, actions: AgentActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            ScreenBar("Her personality", CharState.Idle, actions.onBack)
            when (ui) {
                AgentUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Getting her ready", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is AgentUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is AgentUi.Ready -> AgentContent(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun AgentContent(ui: AgentUi.Ready, actions: AgentActions) {
    val c = Spectra.colors
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SText("She is Spectra. The rest of her you can shape.", style = Spectra.type.bodySmall, color = c.inkSoft)
        ui.error?.let { message ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                TextAction("Dismiss", actions.onDismiss)
            }
        }
        CardColumn(spacing = 8.dp) {
            SText("PERSONA", style = Spectra.type.label, color = c.inkSoft)
            SpectraTextField(ui.draft, actions.onPersona, label = "How she is", singleLine = false, minLines = 8)
            SText(
                "${count(ui.draft.trim().length)} of ${count(ui.max)}",
                style = Spectra.type.bodySmall,
                color = if (ui.tooLong) c.needs else c.inkSoft,
            )
            SpectraButton("Save", actions.onSavePersona, Modifier.fillMaxWidth(), enabled = ui.canSave)
            if (ui.saved) SText("Saved. She will use it from her next message.", style = Spectra.type.bodySmall)
        }
        CardColumn(spacing = 8.dp) {
            SText("WHAT SHE CALLS YOU", style = Spectra.type.label, color = c.inkSoft)
            SText(nicknameLine(ui.nickname))
        }
        CardColumn(spacing = 8.dp) {
            SText("STANDING INSTRUCTIONS", style = Spectra.type.label, color = c.inkSoft)
            SText("Things she keeps doing until you say stop, such as answering in one line.", style = Spectra.type.bodySmall, color = c.inkSoft)
            if (ui.instructions.isEmpty()) SText("None yet.", color = c.inkSoft)
            ui.instructions.forEach { instruction ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SText(instruction.text, Modifier.weight(1f))
                    TextAction("Remove", { actions.onDropInstruction(instruction.id) }, color = c.needs, enabled = !ui.busy)
                }
            }
            SpectraTextField(ui.instructionDraft, actions.onInstruction, label = "Add an instruction", placeholder = "Answer in one line")
            SpectraButton("Add", actions.onAddInstruction, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy && ui.instructionDraft.isNotBlank())
        }
        CardColumn(spacing = 4.dp) {
            SText("MEMORY", style = Spectra.type.label, color = c.inkSoft)
            SText("What she has kept about you, and where each thing came from.")
            TextAction("See what she remembers", actions.onOpenMemory)
        }
    }
}
