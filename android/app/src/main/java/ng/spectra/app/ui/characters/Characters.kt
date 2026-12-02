package ng.spectra.app.ui.characters

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Spectra

/** Tests set this to freeze every character at one instant, in milliseconds. */
val LocalCharacterClock = compositionLocalOf<Float?> { null }

@Composable
private fun rememberClock(state: CharState, reduce: Boolean): () -> Float {
    val fixed = LocalCharacterClock.current
    val clock = remember { Animatable(0f) }
    LaunchedEffect(state, reduce, fixed) {
        clock.snapTo(0f)
        if (fixed != null || reduce) return@LaunchedEffect
        val run = CharacterMotion.runMs(state)
        if (run != null) {
            clock.animateTo(run.toFloat(), tween(run, easing = LinearEasing))
        } else {
            val period = CharacterMotion.periodMs(state)
            while (true) {
                clock.snapTo(0f)
                clock.animateTo(period.toFloat(), tween(period, easing = LinearEasing))
            }
        }
    }
    return { fixed ?: clock.value }
}

@Composable
internal fun CharacterCanvas(
    body: Path,
    bodyColor: Color,
    spectre: Boolean,
    state: CharState,
    diameter: Dp,
    label: String,
    modifier: Modifier,
) {
    val c = Spectra.colors
    val reduce = LocalReduceMotion.current
    val clock = rememberClock(state, reduce)
    Canvas(
        modifier
            .size(diameter)
            .semantics { contentDescription = label }
            .graphicsLayer {
                val pose = CharacterMotion.pose(state, clock(), reduce)
                transformOrigin = TransformOrigin(0.5f, 1f)
                scaleX = pose.scaleX
                scaleY = pose.scaleY
                translationY = -pose.lift * this.size.height / 100f
                translationX = pose.shiftX * this.size.width / 100f
            },
    ) {
        drawCharacter(body, bodyColor, spectre, state, c, clock(), reduce)
    }
}

/** Spectra herself: the spectre with her spectrum hem. */
@Composable
fun Spectre(state: CharState, diameter: Dp, modifier: Modifier = Modifier) {
    CharacterCanvas(Silhouettes.ghost, Spectra.colors.primary, true, state, diameter, "Spectra, ${state.spoken}", modifier)
}

/** A teammate. [shape] picks one of five silhouettes and [hue] one of five hues. */
@Composable
fun Blob(shape: Int, hue: Int, name: String, state: CharState, diameter: Dp, modifier: Modifier = Modifier) {
    val body = Silhouettes.blobs[Math.floorMod(shape, Silhouettes.blobs.size)]
    CharacterCanvas(body, Spectra.colors.hue(hue), false, state, diameter, "$name, ${state.spoken}", modifier)
}
