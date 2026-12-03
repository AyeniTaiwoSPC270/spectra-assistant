package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.phone.PhoneActivityLog
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val TimeOnly = DateTimeFormatter.ofPattern("HH:mm")
private val DayAndTime = DateTimeFormatter.ofPattern("d MMM, HH:mm")

private fun outcomeWords(outcome: String) = when (outcome) {
    "answered" -> "Answered"
    "denied" -> "Refused"
    "failed" -> "Could not do it"
    else -> outcome.replaceFirstChar { it.uppercase() }
}

private fun whenText(ts: Long, now: Long, zone: ZoneId): String {
    val at = Instant.ofEpochMilli(ts).atZone(zone)
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return at.format(if (at.toLocalDate() == today) TimeOnly else DayAndTime)
}

/**
 * The last things she asked this phone for: which part, what happened, and when. It never says what
 * was asked or what was found, and it lives only on this phone.
 */
@Composable
fun PhoneLogScreen(
    entries: List<PhoneActivityLog.Entry>,
    onBack: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
    zone: ZoneId = ZoneId.systemDefault(),
    now: Long = System.currentTimeMillis(),
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("What she asked your phone", CharState.Idle, onBack)
            if (entries.isEmpty()) {
                EmptyState("Nothing yet", "She has not asked your phone for anything. This list lives only on your phone.", state = CharState.Asleep)
            } else {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    item(key = "explain") {
                        SText(
                            "This list lives only on your phone. It shows which part she asked for and what happened, never what was in it.",
                            style = Spectra.type.bodySmall,
                            color = c.inkSoft,
                            modifier = Modifier.padding(horizontal = 4.dp),
                        )
                    }
                    itemsIndexed(entries) { _, entry ->
                        Column(Modifier.fillMaxWidth().spectraCard().padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            SText(entry.power.label, style = Spectra.type.heading)
                            SText("${outcomeWords(entry.outcome)} · ${whenText(entry.ts, now, zone)}", style = Spectra.type.bodySmall, color = c.inkSoft)
                        }
                    }
                    item(key = "clear") { TextAction("Clear this list", onClear, color = c.needs) }
                }
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}
