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
    ground = Color(0xFFF7F7FB),
    surface = Color(0xFFFFFFFF),
    ink = Color(0xFF16162A),
    inkSoft = Color(0xFF5A5A72),
    primary = Color(0xFF5B3FD9),
    onPrimary = Color(0xFFFFFFFF),
    primaryLip = Color(0xFF3F28B0),
    needs = Color(0xFFC4304F),
    onNeeds = Color(0xFFFFFFFF),
    done = Color(0xFF157A57),
    onDone = Color(0xFFFFFFFF),
    eye = Color(0xFF16162A),
    hues = listOf(Color(0xFFFF8A3D), Color(0xFFFFC62E), Color(0xFF8FD43A), Color(0xFF36A2FF), Color(0xFFB65CFF)),
    isDark = false,
)

val DarkColors = SpectraColors(
    ground = Color(0xFF0E0E14),
    surface = Color(0xFF17171F),
    ink = Color(0xFFEEEEF6),
    inkSoft = Color(0xFFA2A2BA),
    primary = Color(0xFF9C8CFF),
    onPrimary = Color(0xFF0E0E14),
    primaryLip = Color(0xFF7561EA),
    needs = Color(0xFFFF7A93),
    onNeeds = Color(0xFF0E0E14),
    done = Color(0xFF3FD3A0),
    onDone = Color(0xFF0E0E14),
    eye = Color(0xFF0E0E14),
    hues = listOf(Color(0xFFFF9A55), Color(0xFFFFD54D), Color(0xFFA6E24F), Color(0xFF55B2FF), Color(0xFFC57FFF)),
    isDark = true,
)
