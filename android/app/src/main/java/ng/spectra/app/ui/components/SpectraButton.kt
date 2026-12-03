package ng.spectra.app.ui.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Motion
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

enum class ButtonKind { Primary, Secondary }

private val Lip = 3.dp

/**
 * A button you can feel. The primary one sits on a 3 dp lip of a darker tone; pressing it
 * moves the face down over the lip, with a tick of haptic feedback.
 */
@Composable
fun SpectraButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Primary,
    enabled: Boolean = true,
) {
    val c = Spectra.colors
    val shape = Spectra.shapes.pill
    val reduce = LocalReduceMotion.current
    val haptics = LocalHapticFeedback.current
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val drop by animateDpAsState(if (pressed && enabled) Lip else 0.dp, tween(if (reduce) 0 else Motion.INSTANT_MS), label = "lip")
    val primary = kind == ButtonKind.Primary

    Box(
        modifier
            .heightIn(min = Space.touch)
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button) {
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
        contentAlignment = Alignment.Center,
        propagateMinConstraints = true,
    ) {
        Box(Modifier.padding(bottom = Lip), propagateMinConstraints = true) {
            if (primary) Box(Modifier.matchParentSize().offset(y = Lip).background(c.primaryLip, shape))
            Box(
                Modifier
                    .offset(y = drop)
                    .then(if (primary) Modifier else Modifier.spectraShadow(shape))
                    .background(if (primary) c.primary else if (LocalOnCard.current) c.ground else c.surface, shape)
                    .padding(horizontal = 22.dp, vertical = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                SText(text, style = Spectra.type.button, color = if (primary) c.onPrimary else c.ink)
            }
        }
    }
}
