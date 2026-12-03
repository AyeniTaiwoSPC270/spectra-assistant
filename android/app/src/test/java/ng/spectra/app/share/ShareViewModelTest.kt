package ng.spectra.app.share

import android.net.Uri
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.ShareGateway
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private class FakeShare : ShareGateway {
        val texts = mutableListOf<List<String?>>()
        val uploads = mutableListOf<List<Any?>>()
        var result: ApiResult<Unit> = ApiResult.Ok(Unit)

        override suspend fun shareText(session: Session, channel: String, text: String?, url: String?, title: String?, note: String?): ApiResult<Unit> {
            texts += listOf(channel, text, url, title, note)
            return result
        }

        override suspend fun shareFile(session: Session, channel: String, name: String, mime: String, bytes: ByteArray, note: String?): ApiResult<Unit> {
            uploads += listOf(channel, name, mime, bytes.size, note)
            return result
        }
    }

    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore(), paired: Boolean = true) = SessionManager(store.also { if (paired) it.save(session) })
    private val file = ShareItem.File(Uri.parse("content://x/1"), "report.pdf", "application/pdf", 2048)
    private fun homeWith(vararg channels: ChannelDto) =
        FakeGateway(homeScript = listOf(ApiResult.Ok(HomeResponse(1, SpectraSummary("idle"), TodaySummary(0, 0, 0), channels.toList()))))

    private fun vm(share: FakeShare = FakeShare(), home: FakeGateway = homeWith(ChannelDto("general", "#general")), sessions: SessionManager = sessions(), reader: FileReader = FileReader { ByteArray(7) }) =
        ShareViewModel(share, home, sessions, reader)

    @Test
    fun theSheetStartsOnGeneralAndOffersTheChannelsFromHome() = runTest {
        val vm = vm(home = homeWith(ChannelDto("general", "#general"), ChannelDto("7", "#jobs")))
        vm.load(listOf(ShareItem.Text("hello")))
        assertEquals("general", vm.state.value.chosen)
        assertEquals(listOf("#general", "#jobs"), vm.state.value.targets.map { it.name })
    }

    @Test
    fun textAndLinksGoWithTheChannelAndTheNoteOnTheFirstOnly() = runTest {
        val share = FakeShare()
        val vm = vm(share)
        vm.load(listOf(ShareItem.Text("Meet at 9"), ShareItem.Link("https://example.com/a", "An article")))
        vm.choose("7")
        vm.onNote("  Put these in my calendar  ")
        vm.send()
        assertEquals(listOf(listOf("7", "Meet at 9", null, null, "Put these in my calendar"), listOf("7", null, "https://example.com/a", "An article", null)), share.texts)
        assertTrue(vm.state.value.sent)
        assertFalse(vm.state.value.busy)
    }

    @Test
    fun aFileIsReadAndSentWithItsNameAndType() = runTest {
        val share = FakeShare()
        val vm = vm(share)
        vm.load(listOf(file))
        vm.send()
        assertEquals(listOf(listOf("general", "report.pdf", "application/pdf", 7, null)), share.uploads)
        assertTrue(vm.state.value.sent)
    }

    @Test
    fun aFileOverTheLimitOrOfTheWrongTypeIsRefusedBeforeAnythingIsRead() = runTest {
        val share = FakeShare()
        var reads = 0
        val vm = vm(share, reader = FileReader { reads += 1; ByteArray(1) })
        vm.load(listOf(file.copy(size = 16L * 1024 * 1024)))
        vm.send()
        assertEquals("That one is too big to hand over (15 MB limit).", vm.state.value.error)
        vm.load(listOf(file.copy(mime = "application/x-msdownload")))
        vm.send()
        assertEquals("I cannot take that kind of file yet.", vm.state.value.error)
        assertEquals(0, reads)
        assertTrue(share.uploads.isEmpty())
    }

    @Test
    fun aFileThatCannotBeOpenedStopsWithAPlainMessage() = runTest {
        val vm = vm(reader = FileReader { null })
        vm.load(listOf(file))
        vm.send()
        assertEquals("I could not open report.pdf.", vm.state.value.error)
        assertFalse(vm.state.value.sent)
    }

    @Test
    fun theServersRefusalIsShownAndNothingMoreIsSent() = runTest {
        val share = FakeShare().apply { result = ApiResult.Failed(FailureKind.Rejected, "That channel does not exist.", "NO_CHANNEL") }
        val vm = vm(share)
        vm.load(listOf(ShareItem.Text("a"), ShareItem.Text("b")))
        vm.send()
        assertEquals("That channel does not exist.", vm.state.value.error)
        assertEquals(1, share.texts.size)
        assertFalse(vm.state.value.sent)
    }

    @Test
    fun anUnpairedPhoneSendsNothing() = runTest {
        val share = FakeShare()
        val vm = vm(share, sessions = sessions(paired = false))
        vm.load(listOf(ShareItem.Text("a")))
        vm.send()
        assertEquals("Pair this phone first.", vm.state.value.error)
        assertTrue(share.texts.isEmpty())
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val vm = vm(FakeShare().apply { result = ApiResult.Failed(FailureKind.Unauthorized, "no") }, sessions = sessions)
        vm.load(listOf(ShareItem.Text("a")))
        vm.send()
        assertNull(sessions.session.value)
    }
}
