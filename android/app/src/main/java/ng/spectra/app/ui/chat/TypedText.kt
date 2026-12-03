package ng.spectra.app.ui.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Spectra
import java.util.Collections

/** Replies already typed in this run of the app, so scrolling back to one never types it out a second time. */
private val Typed: MutableSet<String> = Collections.synchronizedSet(HashSet())

/**
 * A reply that just arrived types itself in over about a second and a half, at the same pace whatever
 * its length. Anything older, a reply already shown, or a phone with animations off shows at once,
 * and TalkBack always reads the whole reply rather than the part typed so far.
 */
@Composable
fun TypedText(text: String, revealKey: String?, modifier: Modifier = Modifier) {
    val reduce = LocalReduceMotion.current
    val instant = revealKey == null || reduce || revealKey in Typed || text.length < 4
    var shown by remember(text, revealKey) { mutableIntStateOf(if (instant) text.length else 0) }
    LaunchedEffect(text, revealKey) {
        if (instant) return@LaunchedEffect
        val step = maxOf(2, text.length / 60)
        while (shown < text.length) {
            delay(25)
            shown = minOf(text.length, shown + step)
        }
        revealKey?.let { Typed += it }
    }
    SText(text.take(shown), modifier.semantics { contentDescription = text })
}

/** The line at the bottom of the chat while she works: her face and what she is doing. */
@Composable
fun ProgressLine(label: String, modifier: Modifier = Modifier) {
    Row(
        modifier.padding(start = 2.dp).semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spectre(CharState.Thinking, 28.dp)
        SText("$label…", color = Spectra.colors.inkSoft, style = Spectra.type.bodySmall)
    }
}
