package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun EmptyState(
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    state: CharState = CharState.Asleep,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(Space.s32),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Spectre(state, 96.dp)
        SText(title, style = Spectra.type.display.copy(fontSize = 28.sp, lineHeight = 32.sp), textAlign = TextAlign.Center)
        SText(body, color = Spectra.colors.inkSoft, textAlign = TextAlign.Center)
        action?.invoke()
    }
}
