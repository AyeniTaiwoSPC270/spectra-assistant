package ng.spectra.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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

enum class Tab(val label: String) { Home("Home"), Team("Team"), Chat("Chat"), Me("Me") }

private object NavPaths {
    val home = Silhouettes.parse("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z")
    val team = Silhouettes.parse("M2.5 20c.6-3.5 3-5 5.5-5s4.9 1.5 5.5 5M14 15.5c3 0 5.7 1.2 6.5 4.5")
    val chat = Silhouettes.parse("M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z")
    val me = Silhouettes.parse("M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6")
}

@Composable
private fun NavIcon(tab: Tab, color: Color) {
    Canvas(Modifier.size(22.dp)) {
        val s = size.width / 24f
        val stroke = Stroke(width = 2.2f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            when (tab) {
                Tab.Home -> drawPath(NavPaths.home, color, style = stroke)
                Tab.Team -> {
                    drawCircle(color, 3.5f, Offset(8f, 9f), style = stroke)
                    drawCircle(color, 3f, Offset(16.5f, 10.5f), style = stroke)
                    drawPath(NavPaths.team, color, style = stroke)
                }
                Tab.Chat -> drawPath(NavPaths.chat, color, style = stroke)
                Tab.Me -> {
                    drawCircle(color, 4f, Offset(12f, 8f), style = stroke)
                    drawPath(NavPaths.me, color, style = stroke)
                }
            }
        }
    }
}

@Composable
private fun NavItem(tab: Tab, on: Boolean, onClick: () -> Unit) {
    val c = Spectra.colors
    val ink = if (on) c.onPrimary else c.inkSoft
    Column(
        Modifier
            .defaultMinSize(minHeight = Space.touch)
            .semantics { selected = on }
            .pressable(onClick, Role.Tab)
            .background(if (on) c.primary else Color.Transparent, Spectra.shapes.pill)
            .padding(horizontal = 18.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        NavIcon(tab, ink)
        SText(tab.label, style = Spectra.type.button.copy(fontSize = 10.sp, lineHeight = 12.sp), color = ink)
    }
}

@Composable
fun BottomNav(selected: Tab, onSelect: (Tab) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier
            .fillMaxWidth()
            .background(Spectra.colors.surface)
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceAround,
    ) {
        Tab.entries.forEach { tab -> NavItem(tab, tab == selected) { onSelect(tab) } }
    }
}
