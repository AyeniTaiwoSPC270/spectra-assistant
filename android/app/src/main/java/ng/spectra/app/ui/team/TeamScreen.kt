package ng.spectra.app.ui.team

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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Everything the Team screen can ask of its view model, so the screen itself holds no state. */
data class TeamActions(
    val onAvatar: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onNew: () -> Unit = {},
    val onOpen: (String) -> Unit = {},
    val onName: (String) -> Unit = {},
    val onRole: (String) -> Unit = {},
    val onTool: (String) -> Unit = {},
    val onShape: (Int) -> Unit = {},
    val onHue: (Int) -> Unit = {},
    val onSave: () -> Unit = {},
    val onDismiss: () -> Unit = {},
    val onAskDrop: (String) -> Unit = {},
    val onCancelDrop: () -> Unit = {},
    val onConfirmDrop: () -> Unit = {},
)

@Composable
fun TeamScreen(ui: TeamUi, actions: TeamActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            TopBar("Team", CharState.Idle, actions.onAvatar)
            when (ui) {
                TeamUi.Loading -> Column(
                    Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Gathering the team", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is TeamUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) {
                    SpectraButton("Try again", actions.onRetry)
                }
                is TeamUi.Ready ->
                    if (ui.members.isEmpty()) {
                        EmptyState("Just me for now", "Make a teammate and hand them the long jobs.", state = CharState.Idle) {
                            SpectraButton("New teammate", actions.onNew)
                        }
                    } else {
                        TeamList(ui, actions)
                    }
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
        if (ui is TeamUi.Ready && ui.editor != null) TeammateEditor(ui, ui.editor, actions)
    }
}

@Composable
private fun TeamList(ui: TeamUi.Ready, actions: TeamActions) {
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        items(ui.members, key = { it.name }) { member -> MemberCard(member) { actions.onOpen(member.name) } }
        item {
            if (ui.members.size >= ui.limit) {
                SText("The team is full. Let one go to make room.", color = Spectra.colors.inkSoft, modifier = Modifier.padding(horizontal = 4.dp))
            } else {
                SpectraButton("New teammate", actions.onNew, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }
        }
    }
}

@Composable
private fun MemberCard(member: Member, onClick: () -> Unit) {
    val c = Spectra.colors
    Row(
        Modifier.fillMaxWidth().spectraCard().pressable(onClick).padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Blob(member.shape, member.hue, member.name, if (member.workingOn != null) CharState.Working else CharState.Idle, 56.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            SText(member.name, style = Spectra.type.heading)
            member.workingOn?.let {
                SText(if (it.isBlank()) "Working now" else "Working on: $it", style = Spectra.type.bodySmall, color = c.primary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            SText(member.role, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
            SText(member.tools.joinToString(" · ").uppercase(), style = Spectra.type.label, color = c.inkSoft, maxLines = 1)
            member.lastJob?.let { SText("Last job: $it", style = Spectra.type.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}
