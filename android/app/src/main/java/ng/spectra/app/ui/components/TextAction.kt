package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** A quiet button that is only words, for the small actions inside a card (Edit, Forget, Fix). */
@Composable
fun TextAction(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Spectra.colors.primary,
    enabled: Boolean = true,
) {
    Box(
        modifier.heightIn(min = Space.touch).pressable(onClick, Role.Button, enabled).padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        SText(text, style = Spectra.type.button, color = if (enabled) color else Spectra.colors.inkSoft)
    }
}
