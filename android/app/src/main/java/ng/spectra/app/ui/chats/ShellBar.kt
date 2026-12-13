package ng.spectra.app.ui.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/**
 * The slim bar under a screen that is not a chat (Today, Tasks): the way back to the drawer, and the way back to
 * the chat. A chat has its own menu button, so it shows no bar.
 */
@Composable
fun ShellBar(onMenu: () -> Unit, onChat: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Column(modifier.fillMaxWidth().background(c.surface)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.inkSoft.copy(alpha = 0.18f)))
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.SpaceAround,
        ) {
            BarItem(Glyph.Menu, "Menu", onMenu)
            BarItem(Glyph.Plus, "Chat", onChat)
        }
    }
}

@Composable
private fun BarItem(glyph: Glyph, label: String, onClick: () -> Unit) {
    val ink = Spectra.colors.inkSoft
    Column(
        Modifier.defaultMinSize(minHeight = Space.touch).pressable(onClick, Role.Button).padding(horizontal = 24.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        GlyphIcon(glyph, ink)
        SText(label, style = Spectra.type.button.copy(fontSize = androidx.compose.ui.unit.TextUnit(11f, androidx.compose.ui.unit.TextUnitType.Sp)), color = ink)
    }
}
