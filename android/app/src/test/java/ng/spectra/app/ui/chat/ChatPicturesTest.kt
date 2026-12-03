package ng.spectra.app.ui.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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

    private val fileId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

    @Test
    fun fileLinesBecomeFileCardsAndLeaveTheWords() {
        val parts = ChatPictures.split("Here it is.\n\n[[file:$fileId|Plan Q3.pdf|application/pdf|1234567]]")
        assertEquals("Here it is.", parts.text)
        assertEquals(listOf(AttachedFile(fileId, "Plan Q3.pdf", "application/pdf", 1234567)), parts.files)
    }

    @Test
    fun malformedOrHostileFileLinesStayAsPlainWords() {
        val lines = listOf(
            "[[file:short|a.pdf|application/pdf|1]]",
            "[[file:$fileId|a.pdf|application/pdf|notanumber]]",
            "[[file:$fileId|a.pdf|application/pdf|99999999999]]",
            "text [[file:$fileId|a.pdf|application/pdf|1]] inline",
            "[[file:$fileId||application/pdf|1]]",
        )
        val parts = ChatPictures.split(lines.joinToString("\n"))
        assertTrue(parts.files.isEmpty())
        assertEquals(lines.joinToString("\n"), parts.text)
    }

    @Test
    fun sizesAndKindsReadPlainly() {
        assertEquals("12 bytes", FileLabels.size(12))
        assertEquals("3 KB", FileLabels.size(3 * 1024L + 5))
        assertEquals("1.5 MB", FileLabels.size((1.5 * 1024 * 1024).toLong()))
        assertEquals("PDF", FileLabels.kind(AttachedFile(fileId, "x.bin", "application/pdf", 1)))
        assertEquals("DOC", FileLabels.kind(AttachedFile(fileId, "report.DOCX", "application/octet-stream", 1)))
        assertEquals("SLIDES", FileLabels.kind(AttachedFile(fileId, "deck.pptx", "application/octet-stream", 1)))
        assertEquals("IMAGE", FileLabels.kind(AttachedFile(fileId, "shot.jpg", "image/jpeg", 1)))
        assertEquals("AUDIO", FileLabels.kind(AttachedFile(fileId, "song.mp3", "audio/mpeg", 1)))
        assertEquals("TEXT", FileLabels.kind(AttachedFile(fileId, "notes.md", "text/markdown", 1)))
        assertEquals("FILE", FileLabels.kind(AttachedFile(fileId, "thing", "application/x-unknown", 1)))
    }

    @Test
    fun aReplyWithAFileShowsItsCardAndTappingItSavesThatFile() {
        val saved = mutableListOf<AttachedFile>()
        val message = ChatMessage("s2", 2, Role.Spectra, null, "Here it is.\n\n[[file:$fileId|Plan Q3.pdf|application/pdf|2048]]", 1)
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f, LocalFileSaver provides { saved += it }) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { MessageBubble(message, null, onRetry = {}) }
            }
        }
        compose.onNodeWithText("Here it is.").assertExists()
        compose.onNodeWithText("[[file:", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Plan Q3.pdf").assertExists()
        compose.onNodeWithText("2 KB \u00b7 Tap to save").assertExists()
        compose.onNodeWithContentDescription("PDF file Plan Q3.pdf, 2 KB. Saves it to your downloads.").performClick()
        assertEquals(listOf(AttachedFile(fileId, "Plan Q3.pdf", "application/pdf", 2048)), saved)
    }
}
