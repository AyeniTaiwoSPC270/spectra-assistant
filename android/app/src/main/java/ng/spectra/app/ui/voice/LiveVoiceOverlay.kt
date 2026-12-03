package ng.spectra.app.ui.voice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.voice.VoiceState

/**
 * The only place live conversation can run: a full-screen overlay that shows her state in words and
 * in her face, and has one big Stop. It sits in the same tree as the chat rather than in a dialog
 * window, and the screen stops the session whenever it is left.
 */
@Composable
fun LiveVoiceOverlay(state: VoiceState, onStop: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    BackHandler(onBack = onStop)
    val (face, caption) = when (state) {
        VoiceState.Idle, VoiceState.Listening -> CharState.Listening to "Listening"
        VoiceState.Transcribing -> CharState.Thinking to "Writing that down"
        VoiceState.Thinking -> CharState.Thinking to "Thinking"
        VoiceState.Speaking -> CharState.Working to "Speaking. Talk over me to stop me."
        is VoiceState.Problem -> CharState.Oops to state.message
    }
    Column(
        modifier.fillMaxSize().background(c.ground).padding(Space.s32),
        verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spectre(face, 180.dp)
        SText(caption, style = Spectra.type.title, textAlign = TextAlign.Center)
        SText("Live listening is on. It stops when you leave this screen.", style = Spectra.type.bodySmall, color = c.inkSoft, textAlign = TextAlign.Center)
        SpectraButton("Stop", onStop, Modifier.fillMaxWidth(), ButtonKind.Primary)
    }
}
