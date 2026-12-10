package ng.spectra.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

private val Chevron = Silhouettes.parse("M15 5L8 12L15 19")

/** The bar for a screen pushed over a tab: a back arrow, the title, and her avatar showing her state. */
@Composable
fun ScreenBar(title: String, avatar: CharState, onBack: (() -> Unit)?, modifier: Modifier = Modifier) {
    val ink = Spectra.colors.ink
    Row(
        modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A tab has nothing to go back to, so it passes no handler and shows no arrow.
        if (onBack != null) Box(
            Modifier.size(Space.touch).pressable(onBack, Role.Button).semantics { contentDescription = "Back" },
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(24.dp)) {
                val s = size.width / 24f
                withTransform({ scale(s, s, pivot = Offset.Zero) }) {
                    drawPath(Chevron, ink, style = Stroke(width = 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
            }
        }
        SText(title, Modifier.weight(1f), style = Spectra.type.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spectre(avatar, 40.dp)
    }
}
