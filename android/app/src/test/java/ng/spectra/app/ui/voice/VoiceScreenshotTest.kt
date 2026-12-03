package ng.spectra.app.ui.voice

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.chat.ChatScreen
import ng.spectra.app.ui.chat.ChatUi
import ng.spectra.app.ui.theme.SpectraTheme
import ng.spectra.app.voice.VoiceState
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class VoiceScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private val chat = ChatUi(
        title = "#general",
        canGoBack = false,
        teammate = null,
        messages = listOf(
            ChatMessage("s1", 1, Role.Me, null, "Remind me to call Ada tomorrow morning.", 1),
            ChatMessage("s2", 2, Role.Spectra, null, "Done. I will remind you at nine.", 2),
        ),
        composer = "",
        loading = false,
        loadFailed = false,
        waiting = false,
        avatar = CharState.Idle,
    )

    private fun composerShot(state: VoiceInputViewModel.State, file: String, dark: Boolean = false) {
        show(dark) { ChatScreen(chat, {}, {}, {}, {}, {}, voice = state) }
        compose.onRoot().captureRoboImage("build/shots/$file.png")
    }

    private fun overlayShot(state: VoiceState, file: String, dark: Boolean = false) {
        show(dark) { LiveVoiceOverlay(state, {}) }
        compose.onRoot().captureRoboImage("build/shots/$file.png")
    }

    @Test
    fun theComposerWithTheMicIdle() = composerShot(VoiceInputViewModel.State(VoiceMode.Tap), "voice-composer-idle-light")

    @Test
    fun theComposerWhileRecording() = composerShot(VoiceInputViewModel.State(VoiceMode.Tap, recording = true), "voice-composer-recording-dark", dark = true)

    @Test
    fun theComposerWhileWritingItDown() =
        composerShot(VoiceInputViewModel.State(VoiceMode.Tap, transcribing = true, message = "Writing it down."), "voice-composer-writing-light")

    @Test
    fun theComposerInLiveMode() = composerShot(VoiceInputViewModel.State(VoiceMode.Live), "voice-composer-live-light")

    @Test
    fun theLiveOverlayListening() = overlayShot(VoiceState.Listening, "voice-live-listening-light")

    @Test
    fun theLiveOverlaySpeakingDark() = overlayShot(VoiceState.Speaking, "voice-live-speaking-dark", dark = true)

    @Test
    fun theLiveOverlayWithAProblem() = overlayShot(VoiceState.Problem("I couldn't hear that. Try again."), "voice-live-problem-light")

    @Test
    fun theOverlayCoversTheChatAndItsStopButtonCallsBack() {
        val seen = mutableListOf<String>()
        show(false) {
            ChatScreen(
                chat.copy(composer = "hello"),
                {}, {}, {}, {}, {},
                voice = VoiceInputViewModel.State(VoiceMode.Live, live = VoiceState.Listening),
                onMic = { seen += "mic" },
                onStopLive = { seen += "stop" },
            )
        }
        compose.onNodeWithText("Stop").performClick()
        assertEquals(listOf("stop"), seen)
    }

    @Test
    fun theMicButtonCallsBack() {
        val seen = mutableListOf<String>()
        show(false) { ChatScreen(chat, {}, {}, {}, {}, {}, voice = VoiceInputViewModel.State(VoiceMode.Tap), onMic = { seen += "mic" }) }
        compose.onNodeWithText("Talk").performClick()
        assertEquals(listOf("mic"), seen)
    }
}
