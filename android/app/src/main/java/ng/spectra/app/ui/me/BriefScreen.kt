package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class BriefActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onMute: (String) -> Unit = {},
    val onUnmute: (String) -> Unit = {},
)

/** What she sends at 7:30 each morning, as it would read right now, with a way to mute any source. */
@Composable
fun BriefScreen(ui: BriefUi, actions: BriefActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Morning brief", CharState.Idle, actions.onBack)
            when (ui) {
                BriefUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Putting the brief together", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is BriefUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is BriefUi.Ready -> BriefList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun BriefList(ui: BriefUi.Ready, actions: BriefActions) {
    val c = Spectra.colors
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "intro") {
            SText(
                "She sends this at 7:30 each morning. It is read only: she never sends or answers anything from it, and each line says why it is here.",
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
        }
        ui.error?.let { message ->
            item(key = "error") {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spectre(CharState.Oops, 32.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                }
            }
        }
        if (ui.brief.sections.isEmpty()) {
            item(key = "empty") { SText("Nothing needs you and nothing ran overnight. A clear day.") }
        }
        items(ui.brief.sections, key = { it.id }) { section ->
            CardColumn(spacing = 8.dp) {
                SText(section.title.uppercase(), style = Spectra.type.label, color = c.inkSoft)
                section.items.forEach { item ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        SText(item.text)
                        SText("Because ${item.why}.", style = Spectra.type.bodySmall, color = c.inkSoft)
                        item.mute?.let { key -> TextAction("Mute this", { actions.onMute(key) }, color = c.needs, enabled = !ui.busy) }
                    }
                }
            }
        }
        ui.brief.notes.forEach { note -> item(key = "note:$note") { SText(note, style = Spectra.type.bodySmall, color = c.inkSoft) } }
        if (ui.brief.muted.isNotEmpty()) {
            item(key = "muted") {
                CardColumn(spacing = 4.dp) {
                    SText("MUTED", style = Spectra.type.label, color = c.inkSoft)
                    ui.brief.muted.forEach { key ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            SText(key, Modifier.weight(1f), style = Spectra.type.bodySmall)
                            TextAction("Bring back", { actions.onUnmute(key) }, enabled = !ui.busy)
                        }
                    }
                }
            }
        }
    }
}
