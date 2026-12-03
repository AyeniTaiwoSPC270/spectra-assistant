package ng.spectra.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

private val Tick = Silhouettes.parse("M6.5 12.5l3.5 3.5 7.5-8")

/**
 * A labelled on/off row. The whole row is the target (at least 48 dp tall) and it reads as a switch to
 * TalkBack. On is shown by the thumb's side and a tick in it as well as by colour, so it never relies
 * on colour alone.
 */
@Composable
fun SpectraSwitch(
    label: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    description: String? = null,
    enabled: Boolean = true,
) {
    val c = Spectra.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = Space.touch)
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SText(label, style = Spectra.type.body)
            description?.let { SText(it, style = Spectra.type.bodySmall, color = c.inkSoft) }
        }
        Box(
            Modifier
                .size(width = 52.dp, height = 30.dp)
                .background(if (checked) c.primary else c.inkSoft.copy(alpha = 0.3f), Spectra.shapes.pill)
                .padding(4.dp),
            contentAlignment = if (checked) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            Box(Modifier.size(22.dp).background(if (checked) c.onPrimary else c.surface, CircleShape), contentAlignment = Alignment.Center) {
                if (checked) {
                    Canvas(Modifier.size(14.dp)) {
                        val s = size.width / 24f
                        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
                            drawPath(Tick, c.primary, style = Stroke(width = 3.2f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                        }
                    }
                }
            }
        }
    }
}
