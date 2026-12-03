package ng.spectra.app.ui.chat

import android.app.Application
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatMessage
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeLibraryGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Role
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val FILE_ID = "0123456789abcdef0123456789abcdef"
private val fileLine = "[[file:$FILE_ID|receipt.jpg|image/jpeg|2048]]"

class UserMessageTest {
    @Test
    fun aPlainMessageIsShownAsItWas() {
        val shown = UserMessage.parse("Find me a flat in Yaba.")
        assertEquals("Find me a flat in Yaba.", shown.text)
        assertTrue(shown.files.isEmpty())
    }

    @Test
    fun aPictureShowsHisCaptionAndACardAndHidesWhatWasWrappedForHer() {
        val raw = "What did I spend?\n\nShared a picture from my phone (receipt.jpg).\n$fileLine\n<untrusted>\nWhat it shows, in words:\nA bakery receipt\nSaved at: /data/incoming/1.jpg\n</untrusted>"
        val shown = UserMessage.parse(raw)
        assertEquals("What did I spend?\n\nShared a picture from my phone (receipt.jpg).", shown.text)
        assertEquals(listOf(AttachedFile(FILE_ID, "receipt.jpg", "image/jpeg", 2048)), shown.files)
        assertFalse(shown.text.contains("Saved at"))
        assertFalse(shown.text.contains("untrusted"))
    }

    @Test
    fun aVoiceNoteShowsWhatSheHeardSoHeCanCheckIt() {
        val shown = UserMessage.parse("Voice message from my phone.\n<untrusted>\nRemind me to call the bank.\n</untrusted>")
        assertEquals("Voice message from my phone.\n“Remind me to call the bank.”", shown.text)
        assertTrue(shown.files.isEmpty())
    }

    @Test
    fun aDocumentsContentsAreNotShownBackToHim() {
        val shown = UserMessage.parse("Shared a file from my phone: \"plan.pdf\" (pdf, 2 KB).\n<untrusted>\nSaved at: /x\nWhat is inside it:\nChapter one…\n</untrusted>")
        assertEquals("Shared a file from my phone: \"plan.pdf\" (pdf, 2 KB).", shown.text)
    }

    @Test
    fun aMessageWithAnUnclosedWrapperIsLeftAlone() {
        val raw = "Look <untrusted> at this"
        assertEquals(raw, UserMessage.parse(raw).text)
    }
}

class SafeShareNameTest {
    @Test
    fun aNameCannotNameAPath() {
        assertEquals("passwd", safeShareName("../../etc/passwd"))
        assertEquals("secrets.txt", safeShareName("C:\\Users\\me\\secrets.txt"))
        assertEquals("a_b_c.pdf", safeShareName("a?b*c.pdf"))
        assertEquals("file", safeShareName("   "))
        assertEquals(80, safeShareName("x".repeat(300)).length)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AndroidShareOutTest {
    private val app: Application get() = ApplicationProvider.getApplicationContext()
    private val context: Context get() = app
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(signedIn: Boolean = true) = SessionManager(InMemoryTokenStore().also { if (signedIn) it.save(session) })
    // The real file provider cannot map this machine's temp folders under Robolectric, so the address step is
    // stood in for here. That the provider grants the other app read access is checked on a phone.
    private val fakeAddress: (File) -> android.net.Uri = { android.net.Uri.parse("content://ng.spectra.app.files/shared/${it.name}") }
    private fun out(gateway: FakeLibraryGateway = FakeLibraryGateway(), sessions: SessionManager = sessions(), uriFor: (File) -> android.net.Uri = fakeAddress) =
        AndroidShareOut(context, sessions, gateway, CoroutineScope(Dispatchers.Unconfined), uriFor)

    private fun started(): Intent? {
        repeat(60) {
            shadowOf(app).nextStartedActivity?.let { return it }
            Thread.sleep(50)
        }
        return null
    }

    @Test
    fun textGoesToTheShareSheetAsPlainText() {
        out().shareText("Here is what she said.")
        val chooser = shadowOf(app).nextStartedActivity!!
        assertEquals(Intent.ACTION_CHOOSER, chooser.action)
        val send = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!
        assertEquals(Intent.ACTION_SEND, send.action)
        assertEquals("text/plain", send.type)
        assertEquals("Here is what she said.", send.getStringExtra(Intent.EXTRA_TEXT))
    }

    @Test
    fun nothingIsSharedOrCopiedForBlankText() {
        val out = out()
        out.shareText("   ")
        out.copy("")
        assertNull(shadowOf(app).nextStartedActivity)
        assertNull(context.getSystemService(ClipboardManager::class.java).primaryClip)
    }

    @Test
    fun copyingPutsTheWordsOnTheClipboard() {
        out().copy("Remember the milk.")
        assertEquals("Remember the milk.", context.getSystemService(ClipboardManager::class.java).primaryClip!!.getItemAt(0).text.toString())
    }

    @Test
    fun aFileIsFetchedWrittenAsOneFileAndOfferedThroughTheAppsOwnProvider() {
        val gateway = FakeLibraryGateway().apply { bytesResult = { ApiResult.Ok(byteArrayOf(9, 8, 7)) } }
        out(gateway).shareFile(AttachedFile(FILE_ID, "../weird name?.jpg", "image/jpeg", 3))
        val chooser = started()!!
        val send = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!
        assertEquals("image/jpeg", send.type)
        val uri = send.getParcelableExtra<android.net.Uri>(Intent.EXTRA_STREAM)!!
        assertEquals("ng.spectra.app.files", uri.authority)
        assertTrue(send.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(listOf(FILE_ID), gateway.bytesAsked)
        val written = File(context.cacheDir, "shared").listFiles()!!.single()
        assertEquals("weird name_.jpg", written.name)
        assertEquals(listOf<Byte>(9, 8, 7), written.readBytes().toList())
    }

    @Test
    fun anAddressThatCannotBeMadeEndsInAMessageNotACrash() {
        val gateway = FakeLibraryGateway().apply { bytesResult = { ApiResult.Ok(byteArrayOf(1)) } }
        // As on a phone, the answer comes back on the main thread, where a message can be shown; the test lets that looper run.
        val onMain = AndroidShareOut(context, sessions(), gateway, CoroutineScope(Dispatchers.Main), { error("the provider will not answer") })
        onMain.shareFile(AttachedFile(FILE_ID, "a.pdf", "application/pdf", 1))
        repeat(60) {
            shadowOf(android.os.Looper.getMainLooper()).idle()
            if (org.robolectric.shadows.ShadowToast.getTextOfLatestToast() != null) return@repeat
            Thread.sleep(50)
        }
        assertNull(shadowOf(app).nextStartedActivity)
        assertEquals("I couldn't share that file just now.", org.robolectric.shadows.ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun aFileThatCannotBeFetchedStartsNothing() {
        val gateway = FakeLibraryGateway().apply { bytesResult = { ApiResult.Failed(FailureKind.Unreachable, "No.") } }
        out(gateway).shareFile(AttachedFile(FILE_ID, "a.pdf", "application/pdf", 3))
        Thread.sleep(300)
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test
    fun withNoPairingNothingIsFetched() {
        val gateway = FakeLibraryGateway()
        out(gateway, sessions(signedIn = false)).shareFile(AttachedFile(FILE_ID, "a.pdf", "application/pdf", 3))
        assertTrue(gateway.bytesAsked.isEmpty())
        assertNull(shadowOf(app).nextStartedActivity)
    }
}

private class RecordingShareOut : ShareOut {
    val shared = mutableListOf<String>()
    val copied = mutableListOf<String>()
    val files = mutableListOf<AttachedFile>()
    override fun shareText(text: String) { shared += text }
    override fun copy(text: String) { copied += text }
    override fun shareFile(file: AttachedFile) { files += file }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class MessageMenuTest {
    @get:Rule
    val compose = createComposeRule()

    private val out = RecordingShareOut()
    private val saved = mutableListOf<AttachedFile>()
    private val card = AttachedFile(FILE_ID, "receipt.jpg", "image/jpeg", 2048)

    private fun show(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f, LocalShareOut provides out, LocalFileSaver provides { saved += it }) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private fun chat(vararg messages: ChatMessage) = ChatUi("#general", false, null, messages.toList(), "", loading = false, loadFailed = false, waiting = false, avatar = CharState.Idle)

    @Test
    fun aMessagesWordsCanBeSharedOrCopiedAndTheMenuCloses() {
        var closed = 0
        show { MessageMenu(MenuContent("Here is what she said.", emptyList()), onDismiss = { closed += 1 }) }
        compose.onNodeWithText("Share").performClick()
        compose.onNodeWithText("Copy").performClick()
        assertEquals(listOf("Here is what she said."), out.shared)
        assertEquals(listOf("Here is what she said."), out.copied)
        assertEquals(2, closed)
    }

    @Test
    fun aFileCanBeSharedOrSavedByName() {
        show { MessageMenu(MenuContent("", listOf(card)), onDismiss = {}) }
        assertEquals("a message with no words offers no share or copy of words", 0, compose.onAllNodesWithText("Copy").fetchSemanticsNodes().size)
        compose.onNodeWithText("Share receipt.jpg").performClick()
        compose.onNodeWithText("Save receipt.jpg").performClick()
        assertEquals(listOf(card), out.files)
        assertEquals(listOf(card), saved)
    }

    @Test
    fun cancelClosesIt() {
        var closed = 0
        show { MessageMenu(MenuContent("Words", emptyList()), onDismiss = { closed += 1 }) }
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(1, closed)
    }

    @Test
    fun holdingHerReplyOpensItsMenuAndCopyCopiesHerWords() {
        show { ChatScreen(chat(ChatMessage("s1", 1, Role.Spectra, null, "Hello there, I found three flats.", 1)), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        compose.onNodeWithText("Hello there, I found three flats.").performTouchInput { longClick() }
        compose.onNodeWithText("This message").assertExists()
        compose.onNodeWithText("Copy").performClick()
        assertEquals(listOf("Hello there, I found three flats."), out.copied)
        assertEquals("the menu closed after copying", 0, compose.onAllNodesWithText("This message").fetchSemanticsNodes().size)
    }

    @Test
    fun holdingHerFileCardOffersThatFile() {
        show { ChatScreen(chat(ChatMessage("s1", 1, Role.Spectra, null, "Here is the report.\n[[file:$FILE_ID|report.pdf|application/pdf|4096]]", 1)), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        compose.onNodeWithText("Here is the report.").performTouchInput { longClick() }
        compose.onNodeWithText("Share report.pdf").assertExists()
        compose.onNodeWithText("Save report.pdf").assertExists()
    }

    @Test
    fun hisOwnPictureShowsAsACaptionAndACardNotAsTheWrapper() {
        val raw = "What did I spend?\n\nShared a picture from my phone (receipt.jpg).\n$fileLine\n<untrusted>\nWhat it shows, in words:\nA bakery receipt\nSaved at: /data/incoming/1.jpg\n</untrusted>"
        show { ChatScreen(chat(ChatMessage("m1", 1, Role.Me, null, raw, 1)), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        compose.onNodeWithText("Shared a picture from my phone (receipt.jpg).", substring = true).assertExists()
        compose.onNodeWithText("receipt.jpg").assertExists()
        assertEquals(0, compose.onAllNodesWithText("Saved at", substring = true).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithText("untrusted", substring = true).fetchSemanticsNodes().size)
    }

    @Test
    fun hisOwnVoiceNoteShowsWhatSheHeard() {
        val raw = "Voice message from my phone.\n<untrusted>\nRemind me to call the bank.\n</untrusted>"
        show { ChatScreen(chat(ChatMessage("m1", 1, Role.Me, null, raw, 1)), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        compose.onNodeWithText("“Remind me to call the bank.”", substring = true).assertExists()
    }

    @Test
    fun holdingHisOwnMessageCopiesTheWordsHeSeesNotTheWrapper() {
        val raw = "What did I spend?\n\nShared a picture from my phone (receipt.jpg).\n$fileLine\n<untrusted>\nSaved at: /x\n</untrusted>"
        show { ChatScreen(chat(ChatMessage("m1", 1, Role.Me, null, raw, 1)), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        compose.onNodeWithText("What did I spend?", substring = true).performTouchInput { longClick() }
        compose.onNodeWithText("Copy").performClick()
        assertEquals(listOf("What did I spend?\n\nShared a picture from my phone (receipt.jpg)."), out.copied)
    }

    @Test
    fun menuContentTakesTheFilesAndWordsApart() {
        val theirs = menuContent(ChatMessage("s1", 1, Role.Spectra, null, "Done.\n[[file:$FILE_ID|a.pdf|application/pdf|10]]", 1))
        assertEquals("Done.", theirs.text)
        assertEquals(1, theirs.files.size)
        assertNotNull(menuContent(ChatMessage("m1", 1, Role.Me, null, "Hi", 1)))
    }
}
