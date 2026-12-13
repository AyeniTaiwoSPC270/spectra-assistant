package ng.spectra.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performTextInput
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatSummaryDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeChatsGateway
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The drawer shell as a person uses it: start a chat, go incognito, find an old chat, rename it, pin it, delete it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ChatsFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private val gateway = FakeGateway()
    private val prefs = InMemoryPreferences()
    private val now = System.currentTimeMillis()
    private val chats = FakeChatsGateway(
        mutableListOf(
            ChatSummaryDto("general", "Main", pinned = true, main = true, updatedAt = now),
            ChatSummaryDto("5", "Exam prep", updatedAt = now),
            ChatSummaryDto("4", "Lagos trip", updatedAt = now - 40L * 86_400_000),
        ),
    )

    private fun start() {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    AppRoot(TestGraph(sessions, gateway, prefs = prefs, chatsGateway = chats))
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun theAppOpensOnAGreetingAndTheNameInSettingsIsUsedWhenAllowed() {
        prefs.displayName = "Taiwo"
        start()
        compose.onNodeWithText("What can I do for you?").assertIsDisplayed()
        compose.onNodeWithText(", Taiwo", substring = true).assertIsDisplayed()
    }

    @Test
    fun withGreetingsTurnedOffTheNameIsLeftOut() {
        prefs.displayName = "Taiwo"
        prefs.personalGreeting = false
        start()
        compose.onNodeWithText("Taiwo", substring = true).assertDoesNotExist()
    }

    @Test
    fun theFirstMessageMakesTheChatOnTheServerAndSendsItOnceTheChatIsOpen() {
        start()
        compose.onNodeWithContentDescription("Message").performTextInput("Plan my week")
        compose.onNodeWithText("Send").performClick()
        compose.waitForIdle()
        assertTrue("the chat was created first", chats.calls.contains("create:false"))
        assertEquals(listOf("2" to "Plan my week"), gateway.sent)
        // The new screen is gone: this is the chat itself, with its own message box.
        compose.onNodeWithText("What can I do for you?").assertDoesNotExist()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
    }

    @Test
    fun anIncognitoChatSaysSoOnTheNewScreenAndInsideTheChat() {
        start()
        compose.onNodeWithContentDescription("Incognito off").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Incognito. Not saved to your history or memory.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Message").performTextInput("a secret")
        compose.onNodeWithText("Send").performClick()
        compose.waitForIdle()
        assertTrue(chats.calls.contains("create:true"))
        assertEquals(listOf("i-abcdef1234" to "a secret"), gateway.sent)
        compose.onNodeWithText("Incognito. Not saved to your history or memory.").assertIsDisplayed()
    }

    @Test
    fun aFailedStartKeepsTheTextAndSaysWhy() {
        chats.failWith = ApiResult.Failed(FailureKind.Unreachable, "no network")
        start()
        compose.onNodeWithContentDescription("Message").performTextInput("Plan my week")
        compose.onNodeWithText("Send").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("I could not start a chat. Check the connection and try again.").assertIsDisplayed()
        compose.onNodeWithText("Plan my week").assertIsDisplayed()
        assertEquals(emptyList<Pair<String, String>>(), gateway.sent)
    }

    @Test
    fun theDrawerListsMainThenTheChatsAndOpeningOneShowsIt() {
        start()
        compose.openMenu()
        compose.onNodeWithContentDescription("Chat: Main").assertIsDisplayed()
        compose.onNodeWithContentDescription("Chat: Exam prep").assertIsDisplayed()
        compose.onNodeWithText("EARLIER").assertIsDisplayed()
        compose.onNodeWithContentDescription("Chat: Exam prep").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Exam prep").assertIsDisplayed()
        compose.onNodeWithContentDescription("Message").assertIsDisplayed()
    }

    @Test
    fun searchNarrowsTheHistory() {
        start()
        compose.openMenu()
        compose.onNodeWithContentDescription("Search chats").performTextInput("lagos")
        compose.waitUntil(5_000) { chats.calls.contains("chats:lagos") }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Chat: Lagos trip").assertIsDisplayed()
        compose.onNodeWithContentDescription("Chat: Exam prep").assertDoesNotExist()
    }

    @Test
    fun aLongPressOffersRenamePinAndDeleteAndDeleteAsksFirst() {
        start()
        compose.openMenu()
        compose.onNodeWithContentDescription("Chat: Exam prep").performTouchInput { longClick() }
        compose.waitForIdle()
        compose.onNodeWithText("Pin").performClick()
        compose.waitForIdle()
        assertTrue(chats.calls.contains("pin:5:true"))

        compose.onNodeWithContentDescription("Chat: Exam prep").performTouchInput { longClick() }
        compose.waitForIdle()
        compose.onNodeWithText("Delete").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Delete this chat?").assertIsDisplayed()
        assertTrue("nothing is deleted until it is confirmed", chats.calls.none { it.startsWith("delete") })
        compose.onNodeWithText("Keep it").performClick()
        compose.waitForIdle()
        assertTrue(chats.calls.none { it.startsWith("delete") })

        compose.onNodeWithContentDescription("Chat: Exam prep").performTouchInput { longClick() }
        compose.waitForIdle()
        compose.onNodeWithText("Delete").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Delete").performClick()
        compose.waitForIdle()
        assertTrue(chats.calls.contains("delete:5"))
        compose.onNodeWithContentDescription("Chat: Exam prep").assertDoesNotExist()
    }

    @Test
    fun mainCannotBeRenamedOrDeletedFromTheDrawer() {
        start()
        compose.openMenu()
        compose.onNodeWithContentDescription("Chat: Main").performTouchInput { longClick() }
        compose.waitForIdle()
        compose.onNodeWithText("Rename").assertDoesNotExist()
    }
}
