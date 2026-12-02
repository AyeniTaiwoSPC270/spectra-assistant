package ng.spectra.app.ui.theme

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.spring

/** Spec section 8. */
object Motion {
    const val INSTANT_MS = 90
    const val QUICK_MS = 160
    const val SNAP_MS = 260
    const val SLOW_MS = 420

    fun <T> snap(): SpringSpec<T> = spring(dampingRatio = 0.65f, stiffness = Spring.StiffnessMediumLow)
}
