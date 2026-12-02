package ng.spectra.app.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import ng.spectra.app.R

@OptIn(ExperimentalTextApi::class)
private fun variableFont(resId: Int, weight: Int) = Font(
    resId = resId,
    weight = FontWeight(weight),
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

/** Spec section 4. Display: Bricolage Grotesque. Body: Instrument Sans. Label: DM Mono. */
@Immutable
data class SpectraTypography(
    val display: TextStyle,
    val title: TextStyle,
    val heading: TextStyle,
    val numeral: TextStyle,
    val body: TextStyle,
    val bodySmall: TextStyle,
    val button: TextStyle,
    val label: TextStyle,
)

/** [bundledFonts] false swaps in system fonts; screenshot tests use it if the JVM cannot load the bundled ones. */
fun spectraTypography(bundledFonts: Boolean = true): SpectraTypography {
    val display = if (bundledFonts) FontFamily(variableFont(R.font.bricolage_grotesque, 600), variableFont(R.font.bricolage_grotesque, 800)) else FontFamily.SansSerif
    val body = if (bundledFonts) {
        FontFamily(
            variableFont(R.font.instrument_sans, 400),
            variableFont(R.font.instrument_sans, 500),
            variableFont(R.font.instrument_sans, 600),
            variableFont(R.font.instrument_sans, 700),
        )
    } else {
        FontFamily.SansSerif
    }
    val label = if (bundledFonts) FontFamily(Font(R.font.dm_mono_regular, FontWeight.Normal), Font(R.font.dm_mono_medium, FontWeight.Medium)) else FontFamily.Monospace
    return SpectraTypography(
        display = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 36.sp, lineHeight = 40.sp, letterSpacing = (-0.025).em),
        title = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, lineHeight = 28.sp, letterSpacing = (-0.02).em),
        heading = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 22.sp),
        numeral = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, lineHeight = 28.sp, letterSpacing = (-0.02).em),
        body = TextStyle(fontFamily = body, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp),
        bodySmall = TextStyle(fontFamily = body, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp),
        button = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp),
        label = TextStyle(fontFamily = label, fontWeight = FontWeight.Medium, fontSize = 11.sp, lineHeight = 14.sp, letterSpacing = 0.08.em),
    )
}
