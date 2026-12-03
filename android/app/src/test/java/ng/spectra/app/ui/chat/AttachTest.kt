package ng.spectra.app.ui.chat

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.AndroidAttachmentReader
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AttachKind
import ng.spectra.app.data.Attachment
import ng.spectra.app.data.AttachmentResult
import ng.spectra.app.data.AttachmentTypes
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeAttachmentReader
import ng.spectra.app.data.FakeShareGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import ng.spectra.app.voice.FakeClipRecorder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private val photoBytes = byteArrayOf(1, 2, 3, 4)
private fun photo(name: String = "receipt.jpg") = Attachment(name, "image/jpeg", photoBytes, AttachKind.Image)

@OptIn(ExperimentalCoroutinesApi::class)
class AttachViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private val reader = FakeAttachmentReader()
    private val share = FakeShareGateway()
    private val recorder = FakeClipRecorder()
    private fun vm(sessions: SessionManager = sessions(), channel: String = "general") = AttachViewModel(reader, share, sessions, channel, recorder)

    @Test
    fun pickingSomethingReadableMakesItTheAttachmentAndClosesTheMenu() = runTest {
        reader.answers["content://picked/1"] = AttachmentResult.Ok(photo())
        val vm = vm()
        vm.openMenu()
        assertTrue(vm.ui.value.menuOpen)
        vm.pick("content://picked/1")
        assertEquals("receipt.jpg", vm.ui.value.attachment?.name)
        assertFalse(vm.ui.value.menuOpen)
        assertFalse(vm.ui.value.reading)
        assertNull(vm.ui.value.error)
    }

    @Test
    fun eachWayThatPickingFailsIsSaidInPlainWords() = runTest {
        val vm = vm()
        reader.answers["big"] = AttachmentResult.TooBig
        reader.answers["odd"] = AttachmentResult.Unsupported
        reader.answers["bad"] = AttachmentResult.Unreadable
        vm.pick("big")
        assertEquals("That one is too big (15 MB limit).", vm.ui.value.error)
        vm.pick("odd")
        assertEquals("I can't take that kind of file yet.", vm.ui.value.error)
        vm.pick("bad")
        assertEquals("I couldn't open that. Try picking it again.", vm.ui.value.error)
        assertNull(vm.ui.value.attachment)
        vm.dismissError()
        assertNull(vm.ui.value.error)
    }

    @Test
    fun sendingGoesToTheChannelWithTheCaptionAndClearsTheAttachment() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        val vm = vm(channel = "7")
        vm.pick("x")
        vm.send("  what did I spend?  ")
        assertEquals(listOf(listOf<Any?>("7", "receipt.jpg", "image/jpeg", 4, "what did I spend?")), share.uploads)
        assertNull(vm.ui.value.attachment)
        assertEquals(1, vm.ui.value.sent)
        vm.send("again")
        assertEquals("with nothing attached nothing goes", 1, share.uploads.size)
    }

    @Test
    fun noCaptionSendsNoNoteAtAll() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        val vm = vm()
        vm.pick("x")
        vm.send("   ")
        assertNull(share.uploads.single().last())
    }

    @Test
    fun aFailedSendKeepsTheAttachmentSoHeCanTryAgain() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        share.result = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        val vm = vm()
        vm.pick("x")
        vm.send("hello")
        assertEquals("receipt.jpg", vm.ui.value.attachment?.name)
        assertEquals("Cannot reach the server.", vm.ui.value.error)
        assertEquals(0, vm.ui.value.sent)
        assertFalse(vm.ui.value.sending)
        share.result = ApiResult.Ok(Unit)
        vm.send("hello")
        assertNull(vm.ui.value.attachment)
        assertEquals(1, vm.ui.value.sent)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        share.result = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val sessions = sessions()
        val vm = vm(sessions)
        vm.pick("x")
        vm.send("hi")
        assertNull(sessions.session.value)
    }

    @Test
    fun removingTheChipDropsTheAttachment() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        val vm = vm()
        vm.pick("x")
        vm.clear()
        assertNull(vm.ui.value.attachment)
    }

    @Test
    fun aVoiceNoteIsRecordedThenSentAsAudioWithoutAName() = runTest {
        val vm = vm()
        assertTrue(vm.startVoice())
        assertTrue(vm.ui.value.recording)
        vm.stopVoice()
        assertFalse(vm.ui.value.recording)
        val note = vm.ui.value.attachment!!
        assertEquals(AttachKind.Voice, note.kind)
        assertEquals("audio/mp4", note.mime)
        vm.send("")
        assertEquals(listOf<Any?>("general", "voice-note.m4a", "audio/mp4", 3, null), share.uploads.single())
    }

    @Test
    fun aTooShortNoteIsSaidAndNothingIsAttached() = runTest {
        recorder.clip = null
        val vm = vm()
        vm.startVoice()
        vm.stopVoice()
        assertNull(vm.ui.value.attachment)
        assertEquals("That was too short. Hold on a little longer.", vm.ui.value.error)
    }

    @Test
    fun aMicrophoneThatWillNotStartIsSaid() = runTest {
        recorder.canStart = false
        val vm = vm()
        assertFalse(vm.startVoice())
        assertFalse(vm.ui.value.recording)
        assertEquals("I couldn't start the microphone.", vm.ui.value.error)
    }

    @Test
    fun youCannotStartASecondRecordingWhileOneIsRunning() = runTest {
        val vm = vm()
        vm.startVoice()
        assertFalse(vm.startVoice())
        assertEquals(1, recorder.starts)
    }

    @Test
    fun leavingTheScreenStopsRecordingAndDropsTheClip() = runTest {
        val vm = vm()
        vm.startVoice()
        vm.leave()
        assertFalse(vm.ui.value.recording)
        assertNull(vm.ui.value.attachment)
        assertEquals(1, recorder.stops)
        vm.leave()
        assertEquals("leaving when nothing is recording stops nothing", 1, recorder.stops)
    }

    @Test
    fun theStateNeverPrintsWhatWasPicked() = runTest {
        reader.answers["x"] = AttachmentResult.Ok(photo())
        val vm = vm()
        vm.pick("x")
        assertFalse(vm.ui.value.toString().contains("[B@"))
        assertTrue(vm.ui.value.toString().contains("receipt.jpg"))
    }

    @Test
    fun aNoticeShowsInTheBar() = runTest {
        val vm = vm()
        vm.openMenu()
        vm.notice("I need the microphone to record a voice note.")
        assertEquals("I need the microphone to record a voice note.", vm.ui.value.error)
        assertFalse(vm.ui.value.menuOpen)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AttachBarTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    @Test
    fun withNothingAttachedItOffersToAttach() {
        var opened = 0
        show { AttachBar(AttachUi(), AttachActions(onOpenMenu = { opened += 1 })) }
        compose.onNodeWithText("Attach a picture, file or voice note").performClick()
        assertEquals(1, opened)
    }

    @Test
    fun anAttachmentIsAChipWithItsKindNameAndSizeAndARemove() {
        var cleared = 0
        show { AttachBar(AttachUi(attachment = photo()), AttachActions(onClear = { cleared += 1 })) }
        compose.onNodeWithText("IMAGE · receipt.jpg · 4 bytes").assertExists()
        compose.onNodeWithText("Remove").performClick()
        assertEquals(1, cleared)
    }

    @Test
    fun aVoiceNoteChipSaysVoiceNoteNotAFileName() {
        show { AttachBar(AttachUi(attachment = Attachment("voice-note.m4a", "audio/mp4", ByteArray(2048), AttachKind.Voice)), AttachActions()) }
        compose.onNodeWithText("Voice note · 2 KB").assertExists()
    }

    @Test
    fun whileRecordingItSaysSoAndOffersStop() {
        var stopped = 0
        show { AttachBar(AttachUi(recording = true), AttachActions(onStopVoice = { stopped += 1 })) }
        compose.onNodeWithText("Recording a voice note…").assertExists()
        compose.onNodeWithText("Stop").performClick()
        assertEquals(1, stopped)
    }

    @Test
    fun whileReadingItSaysItIsGettingReady() {
        show { AttachBar(AttachUi(reading = true), AttachActions()) }
        compose.onNodeWithText("Getting it ready…").assertExists()
    }

    @Test
    fun aProblemIsSaidInWordsAndCanBeDismissed() {
        var dismissed = 0
        show { AttachBar(AttachUi(error = "That one is too big (15 MB limit)."), AttachActions(onDismissError = { dismissed += 1 })) }
        compose.onNodeWithText("That one is too big (15 MB limit).").assertExists()
        compose.onNodeWithText("Dismiss").performClick()
        assertEquals(1, dismissed)
    }

    @Test
    fun theMenuOffersFourWaysAndSaysWhatBecomesOfAVoiceNote() {
        val log = mutableListOf<String>()
        show {
            AttachMenu(
                AttachActions(
                    onPhoto = { log += "photo" },
                    onCamera = { log += "camera" },
                    onFile = { log += "file" },
                    onVoice = { log += "voice" },
                    onCloseMenu = { log += "close" },
                ),
            )
        }
        compose.onNodeWithText("Photo from gallery").performClick()
        compose.onNodeWithText("Take a photo").performClick()
        compose.onNodeWithText("File or document").performClick()
        compose.onNodeWithText("Voice note").performClick()
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("photo", "camera", "file", "voice", "close"), log)
        compose.onNodeWithText("She can look at pictures, read documents and listen to voice notes. A voice note is turned into words and not kept.").assertExists()
    }

    private fun chat(composer: String = "") = ChatUi("#general", false, null, emptyList(), composer, loading = false, loadFailed = false, waiting = false, avatar = CharState.Idle)

    @Test
    fun theChatShowsTheBarAndCanSendAPictureWithNoWords() {
        var sent = 0
        show { ChatScreen(chat(), onText = {}, onSend = { sent += 1 }, onStop = {}, onRetry = {}, onBack = {}, attach = AttachUi(attachment = photo()), attachActions = AttachActions()) }
        compose.onNodeWithText("IMAGE · receipt.jpg · 4 bytes").assertExists()
        compose.onNodeWithText("Send").performClick()
        assertEquals(1, sent)
    }

    @Test
    fun withNothingToSendTheSendButtonDoesNothing() {
        var sent = 0
        show { ChatScreen(chat(), onText = {}, onSend = { sent += 1 }, onStop = {}, onRetry = {}, onBack = {}, attach = AttachUi(), attachActions = AttachActions()) }
        compose.onNodeWithText("Send").performClick()
        assertEquals(0, sent)
    }

    @Test
    fun whileARecordingRunsSendWaitsEvenIfThereAreWords() {
        var sent = 0
        show { ChatScreen(chat("hello"), onText = {}, onSend = { sent += 1 }, onStop = {}, onRetry = {}, onBack = {}, attach = AttachUi(recording = true), attachActions = AttachActions()) }
        compose.onNodeWithText("Send").performClick()
        assertEquals(0, sent)
    }

    @Test
    fun theChatMenuOpensOverTheChat() {
        show { ChatScreen(chat(), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}, attach = AttachUi(menuOpen = true), attachActions = AttachActions()) }
        compose.onNodeWithText("Voice note").assertExists()
    }

    @Test
    fun aChatWithNoAttachSupportShowsNoBar() {
        show { ChatScreen(chat(), onText = {}, onSend = {}, onStop = {}, onRetry = {}, onBack = {}) }
        assertEquals(0, compose.onAllNodesWithText("Attach a picture, file or voice note").fetchSemanticsNodes().size)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AndroidAttachmentReaderTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val reader get() = AndroidAttachmentReader(context)

    private fun file(name: String, bytes: ByteArray): String {
        val folder = File(context.cacheDir, "reader-test").also { it.mkdirs() }
        return Uri.fromFile(File(folder, name).also { it.writeBytes(bytes) }).toString()
    }

    @Test
    fun aSmallPictureIsReadWithItsNameAndType() = runBlocking {
        val result = reader.read(file("receipt.png", photoBytes)) as AttachmentResult.Ok
        assertEquals("receipt.png", result.attachment.name)
        assertEquals("image/png", result.attachment.mime)
        assertEquals(AttachKind.Image, result.attachment.kind)
        assertArrayEquals(photoBytes, result.attachment.bytes)
    }

    @Test
    fun aDocumentIsReadAsAFile() = runBlocking {
        val result = reader.read(file("notes.txt", "hello".toByteArray())) as AttachmentResult.Ok
        assertEquals(AttachKind.File, result.attachment.kind)
        assertEquals("text/plain", result.attachment.mime)
    }

    @Test
    fun aKindOfFileSheCannotTakeIsRefusedBeforeItIsRead() = runBlocking {
        assertEquals(AttachmentResult.Unsupported, reader.read(file("program.exe", byteArrayOf(1))))
        assertEquals(AttachmentResult.Unsupported, reader.read(file("archive.zip", byteArrayOf(1))))
    }

    @Test
    fun aFileOverTheLimitIsRefusedWithoutBeingHeld() = runBlocking {
        val big = ByteArray(AttachmentTypes.MAX_BYTES + 10)
        assertEquals(AttachmentResult.TooBig, reader.read(file("huge.pdf", big)))
    }

    @Test
    fun anEmptyFileAndAMissingOneAreUnreadable() = runBlocking {
        assertEquals(AttachmentResult.Unreadable, reader.read(file("empty.txt", ByteArray(0))))
        assertEquals(AttachmentResult.Unreadable, reader.read("file:///no/such/place/missing.txt"))
        // An address that is not a kind of file she takes is refused for that, before anything is opened.
        assertEquals(AttachmentResult.Unsupported, reader.read("not a uri at all"))
    }

    @Test
    fun theKindsTheServerTakesAreTheKindsThePhoneOffers() {
        for (mime in listOf("image/jpeg", "image/png", "image/webp", "image/gif")) assertEquals(AttachKind.Image, AttachmentTypes.kindOf(mime))
        for (mime in listOf("application/pdf", "text/csv", "audio/mp4", "application/json")) assertEquals(AttachKind.File, AttachmentTypes.kindOf(mime))
        assertNull(AttachmentTypes.kindOf("image/heic"))
        assertNull(AttachmentTypes.kindOf("application/x-msdownload"))
        assertNotNull(AttachmentTypes.pickable.firstOrNull { it == "application/pdf" })
        assertEquals(15 * 1024 * 1024, AttachmentTypes.MAX_BYTES)
    }
}
