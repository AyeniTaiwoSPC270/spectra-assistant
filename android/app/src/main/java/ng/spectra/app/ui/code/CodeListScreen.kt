package ng.spectra.app.ui.code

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
import ng.spectra.app.data.CodeSessionDto
import ng.spectra.app.data.RepoDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class CodeListActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onOpenSession: (Long) -> Unit = {},
    val onNew: (String) -> Unit = {},
    val onGoal: (String) -> Unit = {},
    val onMode: (String) -> Unit = {},
    val onStart: () -> Unit = {},
    val onDismissSheet: () -> Unit = {},
    val onDismissError: () -> Unit = {},
)

/** The repos she can work in and what she has been doing in them. */
@Composable
fun CodeListScreen(ui: CodeListUi, actions: CodeListActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            ScreenBar("Code", CharState.Idle, actions.onBack)
            when (ui) {
                CodeListUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking for her repositories", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is CodeListUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is CodeListUi.Ready -> if (ui.off) {
                    EmptyState("Coding is off", "Coding is not running on this server, so there is nothing to start from here.", state = CharState.Asleep)
                } else {
                    CodeListContent(ui, actions)
                }
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun CodeListContent(ui: CodeListUi.Ready, actions: CodeListActions) {
    val c = Spectra.colors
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
        ui.sheet?.let { sheet ->
            CardColumn(spacing = 10.dp) {
                SText("NEW SESSION IN ${sheet.repo.uppercase()}", style = Spectra.type.label, color = c.inkSoft)
                SpectraTextField(sheet.goal, actions.onGoal, label = "What should she do?", placeholder = "Fix the failing add test", singleLine = false)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CodeModes.forEach { mode -> ChoiceChip(CodeStyle.modeLabel(mode), sheet.mode == mode, { actions.onMode(mode) }) }
                }
                SText("In Ask first, she asks before every change. In Plan only, she changes nothing.", style = Spectra.type.bodySmall, color = c.inkSoft)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Cancel", actions.onDismissSheet, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Start", actions.onStart, Modifier.weight(1f), enabled = sheet.goal.isNotBlank() && !ui.busy)
                }
            }
        }
        SText("REPOSITORIES", Modifier.padding(start = 4.dp), style = Spectra.type.label, color = c.inkSoft)
        if (ui.repos.isEmpty()) {
            SText("No repositories found in her workspace.", color = c.inkSoft)
        } else {
            ui.repos.forEach { repo -> RepoRow(repo) { actions.onNew(repo.name) } }
        }
        SText("RECENT SESSIONS", Modifier.padding(start = 4.dp, top = 8.dp), style = Spectra.type.label, color = c.inkSoft)
        if (ui.sessions.isEmpty()) {
            SText("Nothing yet.", color = c.inkSoft)
        } else {
            ui.sessions.forEach { session -> SessionRow(session) { actions.onOpenSession(session.id) } }
        }
    }
}

@Composable
private fun RepoRow(repo: RepoDto, onNew: () -> Unit) {
    val c = Spectra.colors
    CardColumn(spacing = 6.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                SText(repo.name, style = Spectra.type.heading)
                SText(
                    listOfNotNull(repo.branch, if (repo.dirty) "changes not committed" else null).joinToString(" · ").ifEmpty { "no branch" },
                    style = Spectra.type.bodySmall,
                    color = if (repo.dirty) c.needs else c.inkSoft,
                )
            }
            TextAction("Start", onNew)
        }
    }
}

@Composable
private fun SessionRow(session: CodeSessionDto, onOpen: () -> Unit) {
    val c = Spectra.colors
    CardColumn(Modifier, spacing = 4.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Spectre(CodeStyle.charState(session.status, session.verifyState), 36.dp)
            Column(Modifier.weight(1f)) {
                SText("${session.repo} · ${CodeStyle.modeLabel(session.mode)}", style = Spectra.type.heading, maxLines = 1)
                SText(
                    CodeStyle.label(session.status, session.verifyState),
                    style = Spectra.type.bodySmall,
                    color = CodeStyle.tone(session.status, session.verifyState, c),
                )
            }
            TextAction("Open", onOpen)
        }
        session.goal?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 2) }
    }
}
