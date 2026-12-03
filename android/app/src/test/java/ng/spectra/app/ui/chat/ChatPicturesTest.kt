package ng.spectra.app.ui.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.Role
import ng.spectra.app.ui.ShotSettings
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

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ChatPicturesTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun pictureLinesAreTakenOutOfTheWordsAndKeptInOrder() {
        val parts = ChatPictures.split("Here you go.\n\n![a red door](https://img.example/a.png)\n![](https://img.example/b.png)")
        assertEquals("Here you go.", parts.text)
        assertEquals(listOf(Picture("a red door", "https://img.example/a.png"), Picture("picture", "https://img.example/b.png")), parts.pictures)
    }

    @Test
    fun onlyWholeHttpImageLinesCountAndTheRestStaysAsWords() {
        val text = "See ![inline](https://x.example/i.png) here\n![odd](ftp://x.example/i.png)\n![js](javascript:alert(1))\nplain"
        val parts = ChatPictures.split(text)
        assertTrue(parts.pictures.isEmpty())
        assertEquals(text, parts.text)
    }

    @Test
    fun aReplyWithAPictureShowsItsWordsAndANamedPictureThatOpensIt() {
        val message = ChatMessage("s1", 1, Role.Spectra, null, "Here you go.\n\n![a red door](https://127.0.0.1:1/none.png)", 1)
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { MessageBubble(message, null, onRetry = {}) }
            }
        }
        compose.onNodeWithText("Here you go.").assertExists()
        // The raw markdown is never shown, and the picture is announced even before (or without) loading.
        compose.onNodeWithText("![a red door]", substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription("Picture: a red door. Opens it.").assertExists()
    }
}
