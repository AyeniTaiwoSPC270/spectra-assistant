package ng.spectra.app.ui.chats

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.Silhouettes

/** The small line icons of the drawer and the chat bar, drawn on a 24 by 24 grid like the rest of the app's icons. */
enum class Glyph { Menu, Plus, Search, Library, Scheduled, Today, Tasks, Ideas, Computer, Code, Gear, Ghost, Pin, Back, Forward }

private object GlyphPaths {
    val menu = Silhouettes.parse("M4 7h16M4 12h16M4 17h16")
    val plus = Silhouettes.parse("M12 5v14M5 12h14")
    val searchHandle = Silhouettes.parse("M16 16l4.5 4.5")
    val library = Silhouettes.parse("M5 4h4v16H5zM11 4h4v16h-4zM17.5 5l3 .8-3.6 14.4-3-.8")
    val clockHands = Silhouettes.parse("M12 7v5l3 2")
    val today = Silhouettes.parse("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z")
    val tasks = Silhouettes.parse("M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2")
    val ideas = Silhouettes.parse("M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18")
    val computer = Silhouettes.parse("M3 5h18v11H3zM8 20h8M12 16v4")
    val code = Silhouettes.parse("M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12")
    val gearTicks = Silhouettes.parse("M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1")
    val ghost = Silhouettes.parse("M6 20V11a6 6 0 0 1 12 0v9l-3-2-3 2-3-2z")
    val pin = Silhouettes.parse("M9 4h6l-1 6 3 3H7l3-3zM12 13v7")
    val back = Silhouettes.parse("M15 5L8 12L15 19")
    val forward = Silhouettes.parse("M9 5L16 12L9 19")
}

@Composable
fun GlyphIcon(glyph: Glyph, color: Color, modifier: Modifier = Modifier, size: Dp = 22.dp) {
    Canvas(modifier.size(size)) {
        val s = this.size.width / 24f
        val stroke = Stroke(width = 1.9f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            when (glyph) {
                Glyph.Menu -> drawPath(GlyphPaths.menu, color, style = stroke)
                Glyph.Plus -> drawPath(GlyphPaths.plus, color, style = stroke)
                Glyph.Search -> {
                    drawCircle(color, 6f, Offset(11f, 11f), style = stroke)
                    drawPath(GlyphPaths.searchHandle, color, style = stroke)
                }
                Glyph.Library -> drawPath(GlyphPaths.library, color, style = stroke)
                Glyph.Scheduled -> {
                    drawCircle(color, 9f, Offset(12f, 12f), style = stroke)
                    drawPath(GlyphPaths.clockHands, color, style = stroke)
                }
                Glyph.Today -> drawPath(GlyphPaths.today, color, style = stroke)
                Glyph.Tasks -> drawPath(GlyphPaths.tasks, color, style = stroke)
                Glyph.Ideas -> drawPath(GlyphPaths.ideas, color, style = stroke)
                Glyph.Computer -> drawPath(GlyphPaths.computer, color, style = stroke)
                Glyph.Code -> drawPath(GlyphPaths.code, color, style = stroke)
                Glyph.Gear -> {
                    drawCircle(color, 4f, Offset(12f, 12f), style = stroke)
                    drawPath(GlyphPaths.gearTicks, color, style = stroke)
                }
                Glyph.Ghost -> {
                    drawPath(GlyphPaths.ghost, color, style = stroke)
                    drawCircle(color, 0.9f, Offset(9.5f, 11f))
                    drawCircle(color, 0.9f, Offset(14.5f, 11f))
                }
                Glyph.Pin -> drawPath(GlyphPaths.pin, color, style = stroke)
                Glyph.Back -> drawPath(GlyphPaths.back, color, style = stroke)
                Glyph.Forward -> drawPath(GlyphPaths.forward, color, style = stroke)
            }
        }
    }
}
