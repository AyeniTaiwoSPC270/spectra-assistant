package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Spectra

enum class BadgeKind { Count, Needs }

data class BadgeModel(val kind: BadgeKind, val text: String)

data class TeammateModel(val name: String, val shape: Int, val hue: Int)

data class ChannelRowModel(
    val id: String,
    val name: String,
    val preview: String,
    /** Null for #general, which is Spectra herself. */
    val teammate: TeammateModel?,
    val state: CharState,
    val badge: BadgeModel?,
)

@Composable
fun Badge(model: BadgeModel, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val (fill, ink) = when (model.kind) {
        BadgeKind.Needs -> c.needs to c.onNeeds
        BadgeKind.Count -> c.primary to c.onPrimary
    }
    SText(
        model.text,
        modifier.background(fill, Spectra.shapes.pill).padding(horizontal = 10.dp, vertical = 4.dp),
        style = Spectra.type.button.copy(fontSize = 11.sp),
        color = ink,
        maxLines = 1,
    )
}

@Composable
fun ChannelRow(model: ChannelRowModel, modifier: Modifier = Modifier, onClick: () -> Unit = {}) {
    val c = Spectra.colors
    val shape = Spectra.shapes.card
    Row(
        modifier
            .fillMaxWidth()
            .spectraCard(shape)
            .clip(shape)
            .pressable(onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val who = model.teammate
        if (who == null) Spectre(model.state, 40.dp) else Blob(who.shape, who.hue, who.name, model.state, 40.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SText(model.name, style = Spectra.type.heading, maxLines = 1, overflow = TextOverflow.Ellipsis)
            SText(model.preview, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        model.badge?.let { Badge(it) }
    }
}
