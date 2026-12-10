package ng.spectra.app.ui.computer

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class ComputerActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onControl: () -> Unit = {},
    val onRelease: () -> Unit = {},
    val onTeach: () -> Unit = {},
    val onAskStopTeach: () -> Unit = {},
    val onTeachName: (String) -> Unit = {},
    val onCancelName: () -> Unit = {},
    val onSaveTeach: () -> Unit = {},
    val onOpenRoutines: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** How old a still is, in words. */
fun ageLine(seconds: Int): String = when {
    seconds <= 1 -> "just now"
    seconds < 120 -> "$seconds seconds ago"
    else -> "${seconds / 60} minutes ago"
}

/**
 * Level one of the computer view: one line on what her computer is doing, before the preview (level two)
 * and the full takeover (level three). It says only what the server reports and what he is doing himself.
 */
fun computerStatus(ui: ComputerUi.Ready): Pair<CharState, String> = when {
    ui.controlUrl != null && ui.teaching -> CharState.Listening to "You have her screen, and she is writing down what you do."
    ui.controlUrl != null -> CharState.Listening to "You have her screen."
    ui.state.browser.running -> CharState.Working to "Her browser is open."
    ui.state.desktop.running -> CharState.Idle to "Her screen is on and her browser is closed."
    else -> CharState.Asleep to "Her computer is quiet."
}

/** The words under the sign-in window. She cannot see what he types in it. */
const val PRIVACY_LINE = "She can't see what you type here. Tap Done when you're signed in."

/** A window on her computer: what her browser shows, a way to sign in for her, and a way to teach her a routine. */
@Composable
fun ComputerScreen(
    ui: ComputerUi,
    actions: ComputerActions,
    modifier: Modifier = Modifier,
    /** Draws the live screen once he has taken it over. The real one is a web view; tests put a stand-in here. */
    viewer: @Composable (String) -> Unit = { ViewerWebView(it, Modifier.fillMaxWidth().height(420.dp)) },
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            ScreenBar("Computer", CharState.Idle, actions.onBack)
            when (ui) {
                ComputerUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking at her computer", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is ComputerUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is ComputerUi.Ready -> ComputerContent(ui, actions, viewer)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun ComputerContent(ui: ComputerUi.Ready, actions: ComputerActions, viewer: @Composable (String) -> Unit) {
    val c = Spectra.colors
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ui.error?.let { message ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Spectre(CharState.Oops, 32.dp)
                SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                TextAction("Dismiss", actions.onDismiss)
            }
        }
        ui.savedRoutine?.let {
            CardColumn(spacing = 4.dp) {
                SText("Saved for your approval in Routines.", style = Spectra.type.heading)
                SText("She cannot run it until you approve it.", style = Spectra.type.bodySmall, color = c.inkSoft)
                TextAction("Open Routines", actions.onOpenRoutines)
            }
        }
        val (mood, status) = computerStatus(ui)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Spectre(mood, 40.dp)
            SText(status, Modifier.weight(1f), style = Spectra.type.heading)
        }
        val url = ui.controlUrl
        if (url != null) Controlling(url, ui, actions, viewer) else Watching(ui, actions)
    }
}

@Composable
private fun Watching(ui: ComputerUi.Ready, actions: ComputerActions) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText("HER BROWSER", style = Spectra.type.label, color = c.inkSoft)
        val bitmap by produceState<Bitmap?>(null, ui.shot) { value = decodeShot(ui.shot) }
        val picture = bitmap
        if (picture != null) {
            Image(picture.asImageBitmap(), "A picture of her browser", Modifier.fillMaxWidth().clip(Spectra.shapes.small), contentScale = ContentScale.FillWidth)
            SText(ageLine(ui.shotAge), style = Spectra.type.bodySmall, color = c.inkSoft)
        } else {
            SText(
                if (ui.noShot || !ui.state.browser.running) "She isn't using the browser right now." else "Looking…",
                color = c.inkSoft,
            )
        }
    }
    CardColumn(spacing = 8.dp) {
        SText("SIGN IN FOR HER", style = Spectra.type.label, color = c.inkSoft)
        SText("Take over her screen to sign in somewhere. She can't see what you type, and she keeps the sign-in afterwards.", style = Spectra.type.bodySmall, color = c.inkSoft)
        ui.note?.let { SText(it, style = Spectra.type.bodySmall) }
        if (ui.state.desktop.running) {
            SpectraButton("Open her screen", actions.onControl, Modifier.fillMaxWidth(), enabled = !ui.busy)
            SpectraButton("Hand it back", actions.onRelease, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
        } else {
            SpectraButton("Take control to sign in", actions.onControl, Modifier.fillMaxWidth(), enabled = !ui.busy)
        }
    }
}

@Composable
private fun Controlling(url: String, ui: ComputerUi.Ready, actions: ComputerActions, viewer: @Composable (String) -> Unit) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(PRIVACY_LINE, style = Spectra.type.heading)
        ui.note?.takeIf { it != "She can't see what you type here." }?.let { SText(it, style = Spectra.type.bodySmall) }
    }
    viewer(url)
    SpectraButton("Done", actions.onRelease, Modifier.fillMaxWidth(), enabled = !ui.busy)
    CardColumn(spacing = 8.dp) {
        SText("TEACH HER THIS", style = Spectra.type.label, color = c.inkSoft)
        when {
            ui.askName -> {
                SpectraTextField(ui.teachName, actions.onTeachName, label = "Name this routine", placeholder = "Check my balance")
                SText("Passwords, codes and card details are never written down: it only notes that you type them yourself.", style = Spectra.type.bodySmall, color = c.inkSoft)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SpectraButton("Keep going", actions.onCancelName, Modifier.weight(1f), ButtonKind.Secondary)
                    SpectraButton("Save", actions.onSaveTeach, Modifier.weight(1f), enabled = !ui.busy)
                }
            }
            ui.teaching -> {
                SText("Recording what you do. Do the task once, then stop.", style = Spectra.type.bodySmall)
                SpectraButton("Stop and save", actions.onAskStopTeach, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
            }
            else -> {
                SText("Do a task once and she writes it down as a routine. You approve it before she can ever run it.", style = Spectra.type.bodySmall, color = c.inkSoft)
                SpectraButton("Teach her this", actions.onTeach, Modifier.fillMaxWidth(), ButtonKind.Secondary, enabled = !ui.busy)
            }
        }
    }
}

private suspend fun decodeShot(bytes: ByteArray?): Bitmap? = withContext(Dispatchers.Default) {
    if (bytes == null || bytes.isEmpty()) return@withContext null
    runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }.getOrNull()
}
