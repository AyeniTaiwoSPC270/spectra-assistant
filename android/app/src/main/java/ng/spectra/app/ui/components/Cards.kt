package ng.spectra.app.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Motion
import ng.spectra.app.ui.theme.Spectra

/** The soft shadow of spec section 5. In dark the surface is lighter than the ground, so the shadow stays faint. [tint] colours it. */
@Composable
fun Modifier.spectraShadow(shape: Shape, tint: Color? = null): Modifier {
    val c = Spectra.colors
    val color = tint?.copy(alpha = 0.45f) ?: if (c.isDark) Color.Black.copy(alpha = 0.35f) else c.ink.copy(alpha = 0.12f)
    return this.shadow(elevation = 6.dp, shape = shape, ambientColor = color, spotColor = color)
}

@Composable
fun Modifier.spectraCard(shape: Shape = Spectra.shapes.card): Modifier =
    this.spectraShadow(shape).background(Spectra.colors.surface, shape)

/** A tap target that shrinks slightly while pressed. Reduced motion turns the shrink off. */
@Composable
fun Modifier.pressable(onClick: () -> Unit, role: Role = Role.Button, enabled: Boolean = true): Modifier {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val reduce = LocalReduceMotion.current
    val scale by animateFloatAsState(if (pressed && !reduce) 0.98f else 1f, tween(Motion.INSTANT_MS), label = "press")
    return this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clickable(interactionSource = source, indication = null, enabled = enabled, role = role, onClick = onClick)
}
