package ng.spectra.app.ui.home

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.control.PauseUi
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.ChannelRow
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraSwitch
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TodayStrip
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun HomeScreen(
    ui: HomeUi,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    onOpen: (ChannelRowModel) -> Unit = {},
    onNewChannel: () -> Unit = {},
    onWork: () -> Unit = {},
    onNewTask: () -> Unit = {},
    pause: PauseUi? = null,
    onPause: (Boolean) -> Unit = {},
    onIdeas: () -> Unit = {},
    onLibrary: () -> Unit = {},
    onRoutines: () -> Unit = {},
    onComputer: () -> Unit = {},
    onCode: () -> Unit = {},
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        when (ui) {
            HomeUi.Loading -> Column(
                Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Spectre(CharState.Thinking, 96.dp)
                SText("Waking up", Modifier.padding(top = 12.dp), color = c.inkSoft)
            }
            is HomeUi.Unreachable -> EmptyState(
                title = "No signal",
                body = ui.message,
                modifier = Modifier.align(Alignment.Center),
                state = CharState.Oops,
            ) { SpectraButton("Try again", onRetry) }
            is HomeUi.Ready -> ReadyContent(ui, onOpen, onNewChannel, onWork, onNewTask, pause, onPause, Shortcuts(onIdeas, onLibrary, onRoutines, onComputer, onCode))
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun ReadyContent(
    ui: HomeUi.Ready,
    onOpen: (ChannelRowModel) -> Unit,
    onNewChannel: () -> Unit,
    onWork: () -> Unit,
    onNewTask: () -> Unit,
    pause: PauseUi?,
    onPause: (Boolean) -> Unit,
    shortcuts: Shortcuts,
) {
    LazyColumn(
        Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 24.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item { Hero(ui) }
        item { TodayStrip(ui.needsYou, ui.running, ui.done) }
        if (pause != null && pause.loaded) item(key = "pause") { PauseRow(pause, onPause) }
        item { SpectraButton("Everything she's doing", onWork, Modifier.fillMaxWidth(), ButtonKind.Secondary) }
        item(key = "shortcuts") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Ideas", shortcuts.ideas, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Library", shortcuts.library, Modifier.weight(1f), ButtonKind.Secondary)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Routines", shortcuts.routines, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Computer", shortcuts.computer, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Code", shortcuts.code, Modifier.weight(1f), ButtonKind.Secondary)
                }
            }
        }
        item { SText("CHANNELS", Modifier.padding(start = 4.dp, top = 4.dp), style = Spectra.type.label, color = Spectra.colors.inkSoft) }
        items(ui.channels, key = { it.id }) { row -> ChannelRow(row, onClick = { onOpen(row) }) }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("New channel", onNewChannel, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("New task", onNewTask, Modifier.weight(1f))
            }
        }
        if (ui.offline) item { OfflineNote() }
    }
}

/** The places Home points to beside Everything: her ideas, what she keeps, her routines, her computer and her coding sessions. */
private class Shortcuts(val ideas: () -> Unit, val library: () -> Unit, val routines: () -> Unit, val computer: () -> Unit, val code: () -> Unit)

/** One switch that stops everything she would start on her own. Anything waiting for a yes stays waiting. */
@Composable
private fun PauseRow(pause: PauseUi, onPause: (Boolean) -> Unit) {
    CardColumn(spacing = 4.dp) {
        SpectraSwitch(
            "Pause her",
            pause.paused,
            onPause,
            description = if (pause.paused) {
                "She is paused. Nothing starts and nothing is sent on her own. Switch this off to bring her back."
            } else {
                "Stops tasks, routines and messages she would start on her own."
            },
            enabled = !pause.busy,
        )
        pause.error?.let { SText(it, style = Spectra.type.bodySmall, color = Spectra.colors.needs) }
    }
}

/** On Home her big self is the avatar, so the corner avatar the other screens carry is left out here. */
@Composable
private fun Hero(ui: HomeUi.Ready) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        Spectre(ui.spectra, 92.dp)
        Column(
            Modifier
                .weight(1f)
                .spectraCard(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 6.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            SText("SPECTRA", style = Spectra.type.label, color = Spectra.colors.inkSoft)
            SText(ui.greeting, style = Spectra.type.bodySmall)
        }
    }
}

@Composable
private fun OfflineNote() {
    Row(
        Modifier.fillMaxWidth().spectraCard(Spectra.shapes.medium).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spectre(CharState.Oops, 32.dp)
        SText("I cannot reach home. These numbers are from earlier. I will keep trying.", Modifier.weight(1f), style = Spectra.type.bodySmall)
    }
}
