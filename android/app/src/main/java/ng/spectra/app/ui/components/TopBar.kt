package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Spec section 6.3: a 40 dp Spectra at the right of every screen, showing her state. Tap to talk to her. */
@Composable
fun TopBar(title: String, avatar: CharState, onAvatar: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SText(title, Modifier.weight(1f), style = Spectra.type.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(Modifier.size(Space.touch).pressable(onAvatar, Role.Button), contentAlignment = Alignment.Center) {
            Spectre(avatar, 40.dp)
        }
    }
}
