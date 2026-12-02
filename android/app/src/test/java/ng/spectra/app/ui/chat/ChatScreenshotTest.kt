package ng.spectra.app.ui.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.data.SendState
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.theme.SpectraTheme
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
class ChatScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val conversation = listOf(
        ChatMessage("s1", 1, Role.Me, null, "Find me three data bundles under 5k.", 1),
        ChatMessage("s2", 2, Role.Teammate, "scout", "Compared nine bundles. Three are under 5k.", 2),
        ChatMessage("s3", 3, Role.Spectra, null, "Found three. The 3 GB for 3.5k is the best value. Want me to fill in the order?", 3),
        ChatMessage("s4", 4, Role.Me, null, "Yes please.", 4),
        ChatMessage("p0", null, Role.Me, null, "And remind me to renew it.", 5, SendState.Sending),
        ChatMessage("p1", null, Role.Me, null, "This one did not go.", 6, SendState.Failed),
    )

    private fun ui(
        messages: List<ChatMessage> = conversation,
        composer: String = "",
        waiting: Boolean = false,
        loading: Boolean = false,
        loadFailed: Boolean = false,
        back: Boolean = true,
    ) = ChatUi("#jobs", back, TeammateModel("scout", 0, 3), messages, composer, loading, loadFailed, waiting, if (waiting) CharState.Thinking else CharState.Idle)

    private fun show(
        dark: Boolean,
        ui: ChatUi,
        onText: (String) -> Unit = {},
        onSend: () -> Unit = {},
        onStop: () -> Unit = {},
        onRetry: (String) -> Unit = {},
        onBack: () -> Unit = {},
    ) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { ChatScreen(ui, onText, onSend, onStop, onRetry, onBack) }
            }
        }
    }

    @Test
    fun everyKindOfBubbleLight() {
        show(false, ui(composer = "Thanks, that works"))
        compose.onRoot().captureRoboImage("build/shots/chat-light.png")
    }

    @Test
    fun whileSheIsAnsweringDark() {
        show(true, ui(waiting = true))
        compose.onRoot().captureRoboImage("build/shots/chat-waiting-dark.png")
    }

    @Test
    fun anEmptyChannelLight() {
        show(false, ui(messages = emptyList()))
        compose.onRoot().captureRoboImage("build/shots/chat-empty-light.png")
    }

    @Test
    fun aChannelThatCouldNotLoadDark() {
        show(true, ui(messages = emptyList(), loadFailed = true))
        compose.onRoot().captureRoboImage("build/shots/chat-offline-dark.png")
    }

    @Test
    fun sendCallsBackOnlyWhenThereIsText() {
        var sends = 0
        show(false, ui(composer = ""), onSend = { sends += 1 })
        compose.onNodeWithText("Send").performClick()
        assertEquals(0, sends)
    }

    @Test
    fun sendCallsBackWithText() {
        var sends = 0
        show(false, ui(composer = "hello"), onSend = { sends += 1 })
        compose.onNodeWithText("Send").performClick()
        assertEquals(1, sends)
    }

    @Test
    fun stopIsHiddenWhenNothingIsHappening() {
        show(false, ui(waiting = false))
        compose.onNodeWithText("Stop").assertDoesNotExist()
    }

    @Test
    fun stopCallsBackWhileWaiting() {
        var stops = 0
        show(false, ui(waiting = true), onStop = { stops += 1 })
        compose.onNodeWithText("Stop").assertExists()
        compose.onNodeWithText("Stop").performClick()
        assertEquals(1, stops)
    }

    @Test
    fun aFailedMessageCanBeTappedToRetry() {
        val retried = mutableListOf<String>()
        show(false, ui(), onRetry = { retried += it })
        compose.onNodeWithText("Not sent. Tap to retry").performClick()
        assertEquals(listOf("p1"), retried)
    }

    @Test
    fun theBackArrowShowsOnlyForATopicChannel() {
        var backs = 0
        show(false, ui(back = true), onBack = { backs += 1 })
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, backs)
    }

    @Test
    fun noBackArrowInGeneral() {
        show(false, ui(back = false))
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
    }
}
