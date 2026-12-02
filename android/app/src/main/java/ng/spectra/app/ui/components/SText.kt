package ng.spectra.app.ui.components

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import ng.spectra.app.ui.theme.Spectra

/** The only way text is drawn: a style from the type scale and a colour from the palette. */
@Composable
fun SText(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = Spectra.type.body,
    color: Color = Spectra.colors.ink,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    textAlign: TextAlign? = null,
) {
    BasicText(
        text = text,
        modifier = modifier,
        style = style.copy(color = color, textAlign = textAlign ?: style.textAlign),
        overflow = overflow,
        maxLines = maxLines,
    )
}
