package ng.spectra.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf

val LocalColors = staticCompositionLocalOf { LightColors }
val LocalType = staticCompositionLocalOf<SpectraTypography> { error("Wrap the screen in SpectraTheme") }
val LocalShapes = staticCompositionLocalOf { SpectraShapes() }

/** True when the system "remove animations" setting is on. Every animation checks it. */
val LocalReduceMotion = staticCompositionLocalOf { false }

object Spectra {
    val colors: SpectraColors
        @Composable @ReadOnlyComposable get() = LocalColors.current
    val type: SpectraTypography
        @Composable @ReadOnlyComposable get() = LocalType.current
    val shapes: SpectraShapes
        @Composable @ReadOnlyComposable get() = LocalShapes.current
}

@Composable
fun SpectraTheme(
    dark: Boolean = isSystemInDarkTheme(),
    reduceMotion: Boolean = false,
    bundledFonts: Boolean = true,
    content: @Composable () -> Unit,
) {
    val type = remember(bundledFonts) { spectraTypography(bundledFonts) }
    CompositionLocalProvider(
        LocalColors provides if (dark) DarkColors else LightColors,
        LocalType provides type,
        LocalReduceMotion provides reduceMotion,
        content = content,
    )
}
