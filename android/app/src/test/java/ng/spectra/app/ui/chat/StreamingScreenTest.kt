package ng.spectra.app.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class StreamingScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(reduceMotion: Boolean = false, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, reduceMotion = reduceMotion, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private fun chat(waiting: Boolean, progress: String?) = ChatUi(
        title = "#general",
        canGoBack = false,
        teammate = null,
        messages = listOf(ChatMessage("s1", 1, Role.Me, null, "Find me a flat in Yaba.", 1)),
        composer = "",
        loading = false,
        loadFailed = false,
        waiting = waiting,
        avatar = if (waiting) CharState.Thinking else CharState.Idle,
        progress = progress,
    )

    @Test
    fun whileSheWorksTheChatSaysWhatSheIsDoing() {
        show { ChatScreen(chat(waiting = true, progress = "Looking things up"), {}, {}, {}, {}, {}) }
        compose.onNodeWithText("Looking things up…").assertExists()
        compose.onRoot().captureRoboImage("build/shots/chat-progress-light.png")
    }

    @Test
    fun beforeSheHasSaidAnythingItJustSaysThinking() {
        show { ChatScreen(chat(waiting = true, progress = null), {}, {}, {}, {}, {}) }
        compose.onNodeWithText("Thinking…").assertExists()
    }

    @Test
    fun noProgressLineWhenNothingIsAwaited() {
        show { ChatScreen(chat(waiting = false, progress = "Looking things up"), {}, {}, {}, {}, {}) }
        compose.onNodeWithText("Looking things up…").assertDoesNotExist()
        compose.onNodeWithText("Thinking…").assertDoesNotExist()
    }

    private val reply = "It is done, and here is a longer sentence so the typing takes a few steps to finish."

    @Test
    fun aLiveReplyTypesInAndEndsComplete() {
        compose.mainClock.autoAdvance = false
        show { TypedText(reply, "live-1") }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithText(reply).assertDoesNotExist()
        compose.mainClock.advanceTimeBy(4_000)
        compose.onNodeWithText(reply).assertExists()
    }

    @Test
    fun theWholeReplyIsAlwaysAvailableToTalkBackEvenMidTyping() {
        compose.mainClock.autoAdvance = false
        show { TypedText(reply, "live-2") }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithContentDescription(reply).assertExists()
    }

    @Test
    fun historyAndAPhoneWithAnimationsOffShowTheReplyAtOnce() {
        show { TypedText(reply, null) }
        compose.onNodeWithText(reply).assertExists()
    }

    @Test
    fun withAnimationsOffEvenALiveReplyShowsAtOnce() {
        show(reduceMotion = true) { TypedText(reply, "live-3") }
        compose.onNodeWithText(reply).assertExists()
    }
}
