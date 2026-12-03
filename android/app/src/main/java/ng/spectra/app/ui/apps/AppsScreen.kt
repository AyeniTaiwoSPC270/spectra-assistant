package ng.spectra.app.ui.apps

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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.AppDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class AppsActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onCeiling: (String, String) -> Unit = { _, _ -> },
    val onOpenToken: (AppDto) -> Unit = {},
    val onToken: (String) -> Unit = {},
    val onCancelToken: () -> Unit = {},
    val onSaveToken: () -> Unit = {},
    val onAskDisconnect: (AppDto) -> Unit = {},
    val onCancelDisconnect: () -> Unit = {},
    val onConfirmDisconnect: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** How she stands with an app, in words. */
fun standing(app: AppDto): String = when {
    !app.connected -> "Not connected"
    app.via == "connection" -> "Connected, signed in through the app"
    app.via == "env" -> "Connected, set up on the server"
    app.via == "mcp" -> "Connected through the server"
    else -> "Built in"
}

/** The apps she can use, how far she may go in each, and where a token can be pasted for the ones that take one. */
@Composable
fun AppsScreen(ui: AppsUi, actions: AppsActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Connect apps", CharState.Idle, actions.onBack)
            when (ui) {
                AppsUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking at her apps", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is AppsUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is AppsUi.Ready -> AppsList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun AppsList(ui: AppsUi.Ready, actions: AppsActions) {
    val c = Spectra.colors
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "intro") {
            SText(
                "Choose how far she may go in each app. The stricter of this and your rules always wins.",
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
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
        items(ui.items, key = { it.id }) { app -> AppCard(app, ui, actions) }
    }
}

private val CEILINGS = listOf("read" to "Read only", "draft" to "Draft only", "ask" to "Ask first", "act" to "Act")

@Composable
private fun AppCard(app: AppDto, ui: AppsUi.Ready, actions: AppsActions) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(app.label, style = Spectra.type.heading)
        SText(standing(app), style = Spectra.type.bodySmall, color = c.inkSoft)
        // Four choices do not fit one row on a small phone, so two and two.
        CEILINGS.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { (value, label) -> ChoiceChip(label, app.ceiling == value, { if (!ui.busy) actions.onCeiling(app.id, value) }) }
            }
        }
        when {
            ui.tokenFor?.id == app.id -> TokenEntry(ui, actions)
            ui.confirmDisconnect?.id == app.id -> {
                SText("Disconnect ${app.label}? She loses its sign-in until you connect it again.", style = Spectra.type.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Keep it", actions.onCancelDisconnect, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Disconnect", actions.onConfirmDisconnect, Modifier.weight(1f), enabled = !ui.busy)
                }
            }
            app.provider != null && app.tokenEntry ->
                if (app.connected) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextAction("Replace token", { actions.onOpenToken(app) })
                        TextAction("Disconnect", { actions.onAskDisconnect(app) }, color = c.needs)
                    }
                } else {
                    SpectraButton("Connect", { actions.onOpenToken(app) }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                }
            app.provider != null ->
                if (app.connected) TextAction("Disconnect", { actions.onAskDisconnect(app) }, color = c.needs)
                else SText("Connect it from chat: send /connect ${app.provider}.", style = Spectra.type.bodySmall)
            !app.connected -> SText("Set this up on the server.", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
    }
}

@Composable
private fun TokenEntry(ui: AppsUi.Ready, actions: AppsActions) {
    SpectraTextField(
        ui.token,
        actions.onToken,
        label = "Paste the token",
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        visualTransformation = PasswordVisualTransformation(),
    )
    SText("It goes to your server and is never shown again.", style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SpectraButton("Cancel", actions.onCancelToken, Modifier.weight(1f), ButtonKind.Secondary)
        SpectraButton("Save", actions.onSaveToken, Modifier.weight(1f), enabled = !ui.busy)
    }
}
