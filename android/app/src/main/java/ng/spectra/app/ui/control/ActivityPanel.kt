package ng.spectra.app.ui.control

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ActivityDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val Stamp = DateTimeFormatter.ofPattern("d MMM, HH:mm")

/** What happened, newest first: what she asked to do, what he decided, what he changed. Only sentences. */
@Composable
fun ActivityPanel(ui: ActivityUi, onRetry: () -> Unit, onMore: () -> Unit, modifier: Modifier = Modifier, zone: ZoneId = ZoneId.systemDefault()) {
    val c = Spectra.colors
    when (ui) {
        ActivityUi.Loading -> Column(modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Spectre(CharState.Thinking, 96.dp)
            SText("Looking back", Modifier.padding(top = 12.dp), color = c.inkSoft)
        }
        is ActivityUi.Unreachable -> EmptyState("No signal", ui.message, modifier, CharState.Oops) { SpectraButton("Try again", onRetry) }
        is ActivityUi.Ready ->
            if (ui.items.isEmpty()) {
                EmptyState("Nothing yet", "When she asks to do something, or you change a rule, it shows up here.", modifier, CharState.Idle)
            } else {
                LazyColumn(
                    modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ui.error?.let { message -> item(key = "error") { SText(message, style = Spectra.type.bodySmall) } }
                    items(ui.items, key = { it.id }) { entry -> ActivityRow(entry, zone) }
                    if (ui.hasMore) item(key = "more") { TextAction("Show older", onMore, Modifier.fillMaxWidth(), enabled = !ui.busy) }
                }
            }
    }
}

@Composable
private fun ActivityRow(entry: ActivityDto, zone: ZoneId) {
    val c = Spectra.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
        SText(entry.text, Modifier.weight(1f))
        SText(Stamp.format(Instant.ofEpochMilli(entry.ts).atZone(zone)), style = Spectra.type.label, color = c.inkSoft)
    }
}
