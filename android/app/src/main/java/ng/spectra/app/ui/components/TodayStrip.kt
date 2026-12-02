package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.theme.Spectra

@Composable
fun TodayTile(count: Int, label: String, modifier: Modifier = Modifier, emphasis: Boolean = false) {
    val c = Spectra.colors
    val shape = Spectra.shapes.medium
    val fill = if (emphasis) c.needs else c.surface
    val main = if (emphasis) c.onNeeds else c.ink
    val sub = if (emphasis) c.onNeeds else c.inkSoft
    Column(
        modifier
            .semantics(mergeDescendants = true) { contentDescription = "$count $label" }
            .spectraShadow(shape, tint = if (emphasis) c.needs else null)
            .background(fill, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        SText(count.toString(), style = Spectra.type.numeral, color = main)
        SText(label, style = Spectra.type.bodySmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold), color = sub)
    }
}

/** Spec section 7: Needs you is wider and filled when anything is waiting; the other two stay calm. */
@Composable
fun TodayStrip(needsYou: Int, running: Int, done: Int, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TodayTile(needsYou, "Needs you", Modifier.weight(1.25f), emphasis = needsYou > 0)
        TodayTile(running, "Running", Modifier.weight(1f))
        TodayTile(done, "Done", Modifier.weight(1f))
    }
}
