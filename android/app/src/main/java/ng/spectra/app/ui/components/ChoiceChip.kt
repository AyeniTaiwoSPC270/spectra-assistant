package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** A pill you can switch on and off, or pick one of. Selected is told by shape of fill and by semantics, not by colour alone. */
@Composable
fun ChoiceChip(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(
        modifier
            .heightIn(min = Space.touch)
            .semantics { this.selected = selected }
            .pressable(onClick, Role.Button)
            .spectraShadow(Spectra.shapes.pill)
            .background(if (selected) c.primary else if (LocalOnCard.current) c.ground else c.surface, Spectra.shapes.pill)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) { SText(if (selected) "✓ $text" else text, style = Spectra.type.button, color = if (selected) c.onPrimary else c.ink) }
}
