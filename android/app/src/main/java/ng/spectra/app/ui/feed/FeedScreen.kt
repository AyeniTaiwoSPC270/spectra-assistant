package ng.spectra.app.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.FeedItemDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraSwitch
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class FeedActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onEnabled: (Boolean) -> Unit = {},
    val onRefresh: () -> Unit = {},
    val onLike: (Long) -> Unit = {},
    val onDislike: (Long) -> Unit = {},
    val onDismissIdea: (Long) -> Unit = {},
    val onDoIt: (Long) -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** A few things she could help with. She only suggests; nothing starts until he taps Do it and sees the plan. */
@Composable
fun FeedScreen(ui: FeedUi, actions: FeedActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Ideas", CharState.Idle, actions.onBack)
            when (ui) {
                FeedUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Thinking of things", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is FeedUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is FeedUi.Ready -> if (ui.enabled) IdeasList(ui, actions) else IdeasOff(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun IdeasOff(ui: FeedUi.Ready, actions: FeedActions) {
    EmptyState(
        "Ideas are off",
        "Switch them on and she will suggest a few things each morning. She only suggests: nothing runs until you tap Do it, and you see the plan first.",
        state = CharState.Asleep,
    ) { SpectraButton("Switch ideas on", { actions.onEnabled(true) }, enabled = !ui.busy) }
}

@Composable
private fun IdeasList(ui: FeedUi.Ready, actions: FeedActions) {
    val c = Spectra.colors
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "switch") {
            CardColumn(spacing = 4.dp) {
                SpectraSwitch(
                    "Ideas each morning",
                    true,
                    { actions.onEnabled(it) },
                    description = "She only suggests. Nothing runs until you tap Do it, and you see the plan first.",
                    enabled = !ui.busy,
                )
            }
        }
        ui.error?.let { message ->
            item(key = "error") {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spectre(CharState.Oops, 32.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                    TextAction("Dismiss", actions.onDismiss)
                }
            }
        }
        ui.notice?.let { message -> item(key = "notice") { SText(message, style = Spectra.type.bodySmall) } }
        if (ui.items.isEmpty()) {
            item(key = "empty") { SText("No ideas right now. Ask for some, or check back tomorrow morning.", color = c.inkSoft) }
        }
        items(ui.items, key = { it.id }) { idea -> IdeaCard(idea, ui, actions) }
        item(key = "refresh") {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SpectraButton("Ask for ideas now", actions.onRefresh, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy && ui.refreshesLeft > 0)
                SText(
                    if (ui.refreshesLeft > 0) "${ui.refreshesLeft} more ${if (ui.refreshesLeft == 1) "ask" else "asks"} today." else "That is enough asking for today.",
                    style = Spectra.type.bodySmall,
                    color = c.inkSoft,
                )
            }
        }
    }
}

@Composable
private fun IdeaCard(idea: FeedItemDto, ui: FeedUi.Ready, actions: FeedActions) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(idea.title, style = Spectra.type.heading)
        SText(idea.why, style = Spectra.type.bodySmall, color = c.inkSoft)
        SpectraButton("Do it", { actions.onDoIt(idea.id) }, Modifier.fillMaxWidth(), enabled = !ui.busy)
        SText("She'll show you the plan first.", style = Spectra.type.bodySmall, color = c.inkSoft)
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (idea.status == "liked") SText("✓ Liked", Modifier.padding(horizontal = 8.dp), style = Spectra.type.button)
            else TextAction("Good idea", { actions.onLike(idea.id) }, enabled = !ui.busy)
            TextAction("Not for me", { actions.onDislike(idea.id) }, color = c.needs, enabled = !ui.busy)
            TextAction("Not now", { actions.onDismissIdea(idea.id) }, enabled = !ui.busy)
        }
    }
}
