package ng.spectra.app.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/** Spec section 3. Every colour in the app comes from here. */
@Immutable
data class SpectraColors(
    val ground: Color,
    val surface: Color,
    val ink: Color,
    val inkSoft: Color,
    val primary: Color,
    val onPrimary: Color,
    val primaryLip: Color,
    val needs: Color,
    val onNeeds: Color,
    val done: Color,
    val onDone: Color,
    val eye: Color,
    /** Tangerine, sun, lime, sky, orchid. A teammate owns one. */
    val hues: List<Color>,
    val isDark: Boolean,
) {
    fun hue(index: Int): Color = hues[Math.floorMod(index, hues.size)]
}

val LightColors = SpectraColors(
    ground = Color(0xFFF5F3FF),
    surface = Color(0xFFFFFFFF),
    ink = Color(0xFF1A1545),
    inkSoft = Color(0xFF605C8A),
    primary = Color(0xFF6B4EFF),
    onPrimary = Color(0xFFFFFFFF),
    primaryLip = Color(0xFF4A31D4),
    needs = Color(0xFFD92D59),
    onNeeds = Color(0xFFFFFFFF),
    done = Color(0xFF08855F),
    onDone = Color(0xFFFFFFFF),
    eye = Color(0xFF1A1545),
    hues = listOf(Color(0xFFFF8A3D), Color(0xFFFFC62E), Color(0xFF8FD43A), Color(0xFF36A2FF), Color(0xFFB65CFF)),
    isDark = false,
)

val DarkColors = SpectraColors(
    ground = Color(0xFF0D0A24),
    surface = Color(0xFF1A1642),
    ink = Color(0xFFF1EEFF),
    inkSoft = Color(0xFFA8A3D8),
    primary = Color(0xFF8D77FF),
    onPrimary = Color(0xFF0D0A24),
    primaryLip = Color(0xFF6A53E6),
    needs = Color(0xFFFF6B8A),
    onNeeds = Color(0xFF0D0A24),
    done = Color(0xFF35D6A2),
    onDone = Color(0xFF0D0A24),
    eye = Color(0xFF0D0A24),
    hues = listOf(Color(0xFFFF9A55), Color(0xFFFFD54D), Color(0xFFA6E24F), Color(0xFF55B2FF), Color(0xFFC57FFF)),
    isDark = true,
)
