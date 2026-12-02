package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.Spectra

/** Prism's signature: the five hues across the top edge. Shown on Home and Chat. */
@Composable
fun SpectrumBar(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(4.dp).background(Brush.horizontalGradient(Spectra.colors.hues)))
}
