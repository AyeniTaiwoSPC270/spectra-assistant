package ng.spectra.app.ui.characters

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import ng.spectra.app.ui.theme.SpectraColors

private object FacePaths {
    val smile = Silhouettes.parse("M41 61Q50 70 59 61")
    val wink = Silhouettes.parse("M56 46Q62 38 68 46")
    val smirk = Silhouettes.parse("M40 58Q50 69 63 56")
    val flat = Silhouettes.parse("M44 64H58")
    val sleepMouth = Silhouettes.parse("M45 65H55")
    val happyLeft = Silhouettes.parse("M31 49Q38 39 45 49")
    val happyRight = Silhouettes.parse("M55 49Q62 39 69 49")
    val openSmile = Silhouettes.parse("M39 60Q50 78 61 60Z")
    val sleepLeft = Silhouettes.parse("M31 46Q38 53 45 46")
    val sleepRight = Silhouettes.parse("M55 46Q62 53 69 46")
    val wavy = Silhouettes.parse("M38 68Q44 61 50 67T62 66")
    val tick = Silhouettes.parse("M77 14L82 19L91 9")
    val z = Silhouettes.parse("M74 6H82L74 14H82")
    val drop = Silhouettes.parse("M82 20C82 20 76 28 76 32A6 6 0 0 0 88 32C88 28 82 20 82 20Z")
}

private val Line = Stroke(width = 3.4f, cap = StrokeCap.Round, join = StrokeJoin.Round)
private val Arc = Stroke(width = 3.6f, cap = StrokeCap.Round)

/**
 * Draws a character on a 100 by 100 grid scaled to the canvas. [body] is the outline;
 * [spectre] adds the spectrum hem. The clock is in milliseconds and only moves the dots,
 * the sleeping "z" and the halo; the body's own movement is applied by the caller.
 */
internal fun DrawScope.drawCharacter(
    body: Path,
    bodyColor: Color,
    spectre: Boolean,
    state: CharState,
    c: SpectraColors,
    clockMs: Float,
    reduceMotion: Boolean,
) {
    val unit = size.width / 100f
    withTransform({ scale(unit, unit, pivot = Offset.Zero) }) {
        val glow = CharacterMotion.glow(state, clockMs, reduceMotion)
        if (glow > 0f) {
            drawCircle(
                brush = Brush.radialGradient(listOf(c.needs.copy(alpha = glow), Color.Transparent), center = Offset(50f, 50f), radius = 78f),
                radius = 78f,
                center = Offset(50f, 50f),
            )
        }
        drawPath(body, bodyColor)
        if (spectre) {
            clipPath(body) {
                c.hues.forEachIndexed { i, hue -> drawRect(hue, topLeft = Offset(0f, 62f + 5f * i), size = Size(100f, 5f)) }
            }
        }
        drawPath(
            body,
            Brush.radialGradient(0f to Color.White.copy(alpha = 0.4f), 0.6f to Color.Transparent, center = Offset(30f, 22f), radius = 78f),
        )
        drawFace(state, spectre, c, clockMs, reduceMotion)
    }
}

private fun DrawScope.wideEyes(eye: Color) {
    drawCircle(eye, 6.2f, Offset(38f, 45f))
    drawCircle(eye, 6.2f, Offset(62f, 45f))
}

private fun DrawScope.smallO(eye: Color) = drawOval(eye, topLeft = Offset(45.6f, 60.6f), size = Size(8.8f, 10.8f))

private fun DrawScope.drawDots(c: SpectraColors, clockMs: Float) {
    listOf(36f, 50f, 64f).forEachIndexed { i, x ->
        val hop = CharacterMotion.dotBounce(clockMs, i)
        drawCircle(c.inkSoft.copy(alpha = 0.45f + 0.55f * hop), 3.4f, Offset(x, -8f - 5f * hop))
    }
}

private fun DrawScope.drawFace(state: CharState, spectre: Boolean, c: SpectraColors, clockMs: Float, reduceMotion: Boolean) {
    val eye = c.eye
    when (state) {
        CharState.Idle ->
            if (spectre) {
                drawCircle(eye, 5.2f, Offset(38f, 44f))
                drawPath(FacePaths.wink, eye, style = Arc)
                drawPath(FacePaths.smirk, eye, style = Line)
            } else {
                drawCircle(eye, 5f, Offset(38f, 46f))
                drawCircle(eye, 5f, Offset(62f, 46f))
                drawPath(FacePaths.smile, eye, style = Line)
            }
        CharState.Listening -> {
            wideEyes(eye)
            smallO(eye)
        }
        CharState.Thinking -> {
            drawCircle(eye, 4.8f, Offset(42f, 43f))
            drawCircle(eye, 4.8f, Offset(64f, 43f))
            drawPath(FacePaths.flat, eye, style = Line)
            drawDots(c, clockMs)
        }
        CharState.Working -> {
            drawCircle(eye, 4.8f, Offset(41f, 47f))
            drawCircle(eye, 4.8f, Offset(63f, 47f))
            drawPath(FacePaths.flat, eye, style = Line)
            drawDots(c, clockMs)
        }
        CharState.Needs -> {
            wideEyes(eye)
            smallO(eye)
            drawCircle(c.needs, 13f, Offset(84f, 14f))
            drawLine(c.onNeeds, Offset(84f, 8f), Offset(84f, 15f), strokeWidth = 3.6f, cap = StrokeCap.Round)
            drawCircle(c.onNeeds, 1.9f, Offset(84f, 20.5f))
        }
        CharState.Done -> {
            drawPath(FacePaths.happyLeft, eye, style = Arc)
            drawPath(FacePaths.happyRight, eye, style = Arc)
            drawPath(FacePaths.openSmile, eye)
            drawCircle(c.done, 13f, Offset(84f, 14f))
            drawPath(FacePaths.tick, c.onDone, style = Stroke(width = 3.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        CharState.Asleep -> {
            drawPath(FacePaths.sleepLeft, eye, style = Arc)
            drawPath(FacePaths.sleepRight, eye, style = Arc)
            drawPath(FacePaths.sleepMouth, eye, style = Line)
            val k = if (reduceMotion) 0.35f else (clockMs / 3200f) % 1f
            val fade = if (k < 0.35f) k / 0.35f else 1f - (k - 0.35f) / 0.65f
            withTransform({ translate(6f * k, 5f - 14f * k) }) {
                drawPath(FacePaths.z, c.inkSoft.copy(alpha = fade), style = Stroke(width = 2.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
        CharState.Oops -> {
            drawCircle(eye, 6.4f, Offset(38f, 45f))
            drawCircle(eye, 3.8f, Offset(62f, 47f))
            drawPath(FacePaths.wavy, eye, style = Line)
            drawPath(FacePaths.drop, c.inkSoft)
        }
    }
}
