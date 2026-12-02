package ng.spectra.app.ui.characters

import androidx.compose.ui.util.lerp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** How a character is posed at one instant. Lengths are in character units: a character is 100 wide. */
data class Pose(val scaleX: Float = 1f, val scaleY: Float = 1f, val lift: Float = 0f, val shiftX: Float = 0f)

/** The motion of every state as pure functions of a clock in milliseconds. Spec section 8. */
object CharacterMotion {
    const val NEEDS_CYCLE_MS = 1900
    const val NEEDS_CYCLES = 10
    const val NEEDS_RUN_MS = NEEDS_CYCLE_MS * NEEDS_CYCLES
    const val GLOW_CYCLE_MS = 3000
    const val GLOW_HELD = 0.6f
    const val DONE_MS = 900

    private val TAU = (2 * PI).toFloat()
    private val HALF_TAU = PI.toFloat()

    private class Key(val at: Float, val pose: Pose)

    private val boingKeys = listOf(
        Key(0.00f, Pose()),
        Key(0.14f, Pose(scaleX = 1.13f, scaleY = 0.84f)),
        Key(0.34f, Pose(scaleX = 0.92f, scaleY = 1.10f, lift = 13f)),
        Key(0.54f, Pose(scaleX = 1.10f, scaleY = 0.88f)),
        Key(0.70f, Pose(scaleX = 0.97f, scaleY = 1.04f)),
        Key(0.84f, Pose()),
        Key(1.00f, Pose()),
    )

    private val shakeKeys = listOf(
        Key(0.00f, Pose()),
        Key(0.70f, Pose()),
        Key(0.74f, Pose(shiftX = -3f)),
        Key(0.78f, Pose(shiftX = 3f)),
        Key(0.82f, Pose(shiftX = -2f)),
        Key(0.86f, Pose(shiftX = 2f)),
        Key(1.00f, Pose()),
    )

    fun periodMs(state: CharState): Int = when (state) {
        CharState.Idle -> 4000
        CharState.Listening -> 1200
        CharState.Thinking -> 1400
        CharState.Working -> 1600
        CharState.Needs -> NEEDS_CYCLE_MS
        CharState.Done -> DONE_MS
        CharState.Asleep -> 4000
        CharState.Oops -> 2600
    }

    /** How long the clock runs before it stops, or null when the state loops for as long as it is shown. */
    fun runMs(state: CharState): Int? = when (state) {
        CharState.Needs -> NEEDS_RUN_MS
        CharState.Done -> DONE_MS
        else -> null
    }

    fun pose(state: CharState, clockMs: Float, reduceMotion: Boolean): Pose {
        if (reduceMotion) return Pose()
        val period = periodMs(state)
        val t = (((clockMs % period) + period) % period) / period
        return when (state) {
            CharState.Idle -> Pose(lift = 3f * sin(TAU * t))
            CharState.Listening -> Pose(shiftX = 2f * sin(TAU * t))
            CharState.Thinking -> Pose(shiftX = 1.5f * sin(TAU * t))
            CharState.Working -> Pose(lift = 1.5f * sin(TAU * t))
            CharState.Needs -> sample(boingKeys, t)
            CharState.Done -> Pose(lift = 6f * sin(HALF_TAU * t))
            CharState.Asleep -> Pose(scaleY = 1f + 0.02f * sin(TAU * t))
            CharState.Oops -> sample(shakeKeys, t)
        }
    }

    /** The halo behind a character that needs him, 0 to 1. Only the Needs state glows. */
    fun glow(state: CharState, clockMs: Float, reduceMotion: Boolean): Float {
        if (state != CharState.Needs) return 0f
        if (reduceMotion || clockMs >= NEEDS_RUN_MS) return GLOW_HELD
        val t = (clockMs % GLOW_CYCLE_MS) / GLOW_CYCLE_MS
        return 0.35f + 0.5f * (0.5f - 0.5f * cos(TAU * t))
    }

    /** How high the n-th dot above a working character is hopping, 0 to 1. */
    fun dotBounce(clockMs: Float, index: Int): Float {
        val k = (((clockMs / 1200f) - index * 0.125f) % 1f + 1f) % 1f
        return if (k < 0.3f) sin(HALF_TAU * k / 0.3f) else 0f
    }

    private fun sample(keys: List<Key>, t: Float): Pose {
        val x = t.coerceIn(0f, 1f)
        val next = keys.indexOfFirst { it.at >= x }.coerceAtLeast(1)
        val a = keys[next - 1]
        val b = keys[next]
        val f = if (b.at == a.at) 1f else (x - a.at) / (b.at - a.at)
        return Pose(
            scaleX = lerp(a.pose.scaleX, b.pose.scaleX, f),
            scaleY = lerp(a.pose.scaleY, b.pose.scaleY, f),
            lift = lerp(a.pose.lift, b.pose.lift, f),
            shiftX = lerp(a.pose.shiftX, b.pose.shiftX, f),
        )
    }
}
