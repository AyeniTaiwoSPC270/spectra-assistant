package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * True inside a card, where the surface colour is the card's own. Pills drawn there (a secondary
 * button, an unselected chip) use the ground colour instead, so they do not melt into the card.
 */
val LocalOnCard = compositionLocalOf { false }

/** A card with its content in a column. Everything inside knows it is sitting on a card. */
@Composable
fun CardColumn(
    modifier: Modifier = Modifier,
    padding: Dp = 16.dp,
    spacing: Dp = 8.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    CompositionLocalProvider(LocalOnCard provides true) {
        Column(
            modifier.fillMaxWidth().spectraCard().padding(padding),
            verticalArrangement = Arrangement.spacedBy(spacing),
            content = content,
        )
    }
}
