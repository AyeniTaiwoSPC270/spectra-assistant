package ng.spectra.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Four tabs. Everything technical lives under You, then Advanced. */
enum class Tab(val label: String) { Home("Home"), Chat("Chat"), Work("Work"), You("You") }

private object NavPaths {
    val home = Silhouettes.parse("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z")
    val chat = Silhouettes.parse("M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z")
    val workCase = Silhouettes.parse("M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z")
    val workHandle = Silhouettes.parse("M9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2")
    val you = Silhouettes.parse("M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6")
}

@Composable
private fun NavIcon(tab: Tab, color: Color) {
    Canvas(Modifier.size(22.dp)) {
        val s = size.width / 24f
        val stroke = Stroke(width = 1.9f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            when (tab) {
                Tab.Home -> drawPath(NavPaths.home, color, style = stroke)
                Tab.Chat -> drawPath(NavPaths.chat, color, style = stroke)
                Tab.Work -> {
                    drawPath(NavPaths.workCase, color, style = stroke)
                    drawPath(NavPaths.workHandle, color, style = stroke)
                }
                Tab.You -> {
                    drawCircle(color, 4f, Offset(12f, 8f), style = stroke)
                    drawPath(NavPaths.you, color, style = stroke)
                }
            }
        }
    }
}

/** Calm: the selected tab is the primary colour with a short bar above it; nothing is filled. */
@Composable
private fun NavItem(tab: Tab, on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val ink = if (on) c.primary else c.inkSoft
    Column(
        modifier
            .defaultMinSize(minHeight = Space.touch)
            .semantics { selected = on }
            .pressable(onClick, Role.Tab)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Box(
            Modifier
                .size(width = 20.dp, height = 3.dp)
                .background(if (on) c.primary else Color.Transparent, Spectra.shapes.pill),
        )
        NavIcon(tab, ink)
        SText(tab.label, style = Spectra.type.button.copy(fontSize = 11.sp, lineHeight = 13.sp), color = ink)
    }
}

@Composable
fun BottomNav(selected: Tab, onSelect: (Tab) -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Column(modifier.fillMaxWidth().background(c.surface)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.inkSoft.copy(alpha = 0.18f)))
        Row(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.SpaceAround,
        ) {
            Tab.entries.forEach { tab -> NavItem(tab, tab == selected, { onSelect(tab) }) }
        }
    }
}
