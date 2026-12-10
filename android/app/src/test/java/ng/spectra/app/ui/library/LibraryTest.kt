package ng.spectra.app.ui.library

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeLibraryGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.LibraryCounts
import ng.spectra.app.data.LibraryItemDto
import ng.spectra.app.data.LibraryResponse
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private fun item(id: Long, name: String, mime: String, kind: String, source: String = "upload", summary: String = "", size: Long = 2048) =
    LibraryItemDto(id, kind, name, mime, size, source, "general", summary, fileId = id.toString().padStart(32, 'a'), createdAt = id)

private val photo = item(9, "receipt.jpg", "image/jpeg", "image", summary = "A receipt from a bakery.")
private val report = item(8, "report.pdf", "application/pdf", "document", source = "made", summary = "Quarterly numbers.")
private val zip = item(7, "backup.zip", "application/zip", "other")
private val counts = LibraryCounts(all = 3, image = 1, document = 1, other = 1)
private fun page(vararg items: LibraryItemDto, more: Boolean = false) = ApiResult.Ok(LibraryResponse(items.toList(), more, counts))

@OptIn(ExperimentalCoroutinesApi::class)
class LibraryViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun ready(vm: LibraryViewModel) = vm.ui.value as LibraryUi.Ready

    @Test
    fun loadingShowsEverythingNewestFirstAndAFailureShowsTheMessage() = runTest {
        val gateway = FakeLibraryGateway(page(photo, report, zip))
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        assertEquals(listOf(9L, 8L, 7L), ready(vm).items.map { it.id })
        assertEquals(counts, ready(vm).counts)
        assertEquals(listOf<Pair<String?, Long?>>(null to null), gateway.listCalls)
        val other = LibraryViewModel(FakeLibraryGateway(ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")), sessions())
        other.load()
        assertEquals(LibraryUi.Unreachable("I can't reach the server."), other.ui.value)
    }

    @Test
    fun eachFilterAsksForItsOwnKindAndChoosingTheSameOneAgainAsksNothing() = runTest {
        val gateway = FakeLibraryGateway(page(photo, report, zip))
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        gateway.libraryResult = page(photo)
        vm.setFilter(LibraryFilter.Images)
        assertEquals("image", gateway.listCalls.last().first)
        assertEquals(LibraryFilter.Images, ready(vm).filter)
        vm.setFilter(LibraryFilter.Images)
        assertEquals(2, gateway.listCalls.size)
        vm.setFilter(LibraryFilter.Documents)
        assertEquals("document", gateway.listCalls.last().first)
        vm.setFilter(LibraryFilter.Other)
        assertEquals("other", gateway.listCalls.last().first)
        vm.setFilter(LibraryFilter.All)
        assertNull(gateway.listCalls.last().first)
    }

    @Test
    fun moreComesFromTheLastIdSeenWithTheSameFilter() = runTest {
        val gateway = FakeLibraryGateway(page(photo, report, more = true))
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        gateway.libraryResult = page(zip)
        vm.loadMore()
        assertEquals(null to 8L, gateway.listCalls.last())
        assertEquals(listOf(9L, 8L, 7L), ready(vm).items.map { it.id })
        assertFalse(ready(vm).hasMore)
        vm.loadMore()
        assertEquals("nothing older, so no more asking", 2, gateway.listCalls.size)
    }

    @Test
    fun deletingAsksFirstThenRemovesItAndReadsTheLibraryAgain() = runTest {
        val gateway = FakeLibraryGateway(page(photo, report, zip))
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        vm.select(9)
        assertEquals(9L, ready(vm).selected)
        vm.askDelete(photo)
        vm.cancelDelete()
        assertTrue(gateway.deleted.isEmpty())
        vm.askDelete(photo)
        gateway.libraryResult = page(report, zip)
        vm.confirmDelete()
        assertEquals(listOf(9L), gateway.deleted)
        assertEquals(listOf(8L, 7L), ready(vm).items.map { it.id })
        assertNull(ready(vm).confirmDelete)
    }

    @Test
    fun aFailedDeleteKeepsTheItemAndSaysWhy() = runTest {
        val gateway = FakeLibraryGateway(page(photo)).apply { deleteResult = ApiResult.Failed(FailureKind.Server, "Something went wrong.") }
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        vm.askDelete(photo)
        vm.confirmDelete()
        assertEquals(listOf(9L), ready(vm).items.map { it.id })
        assertEquals("Something went wrong.", ready(vm).error)
        assertFalse(ready(vm).busy)
        vm.dismissError()
        assertNull(ready(vm).error)
    }

    @Test
    fun selectingTheSameItemTwiceClosesItsActions() = runTest {
        val vm = LibraryViewModel(FakeLibraryGateway(page(photo)), sessions())
        vm.load()
        vm.select(9)
        vm.select(9)
        assertNull(ready(vm).selected)
    }

    @Test
    fun onlyPicturesAreFetchedForThumbnailsAndEachOnlyOnce() = runTest {
        val bytes = byteArrayOf(1, 2, 3)
        val gateway = FakeLibraryGateway(page(photo, report)).apply { bytesResult = { ApiResult.Ok(bytes) } }
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        assertNull("a document is never fetched for a thumbnail", vm.thumbnail(report))
        assertTrue(gateway.bytesAsked.isEmpty())
        assertArrayEquals(bytes, vm.thumbnail(photo))
        assertArrayEquals(bytes, vm.thumbnail(photo))
        assertEquals("the second look comes from memory", listOf(photo.fileId), gateway.bytesAsked)
    }

    @Test
    fun aThumbnailThatCannotBeFetchedIsNullNotACrash() = runTest {
        val gateway = FakeLibraryGateway(page(photo)).apply { bytesResult = { ApiResult.Failed(FailureKind.Unreachable, "No.") } }
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        assertNull(vm.thumbnail(photo))
    }

    @Test
    fun onlyTheLatestPicturesAreKeptInMemory() = runTest {
        val pictures = (1L..30L).map { item(it, "p$it.png", "image/png", "image") }
        val gateway = FakeLibraryGateway(page(*pictures.toTypedArray())).apply { bytesResult = { ApiResult.Ok(byteArrayOf(1)) } }
        val vm = LibraryViewModel(gateway, sessions())
        vm.load()
        pictures.forEach { vm.thumbnail(it) }
        assertEquals(30, gateway.bytesAsked.size)
        vm.thumbnail(pictures.last())
        assertEquals("the newest is still remembered", 30, gateway.bytesAsked.size)
        vm.thumbnail(pictures.first())
        assertEquals("the oldest was let go and is fetched again", 31, gateway.bytesAsked.size)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        LibraryViewModel(FakeLibraryGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class LibraryScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun ready(vararg items: LibraryItemDto, selected: Long? = null, confirm: LibraryItemDto? = null, filter: LibraryFilter = LibraryFilter.All) =
        LibraryUi.Ready(items.toList(), filter, counts, hasMore = false, selected = selected, confirmDelete = confirm)

    private fun show(ui: LibraryUi, actions: LibraryActions = LibraryActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { LibraryScreen(ui, actions) }
            }
        }
    }

    @Test
    fun eachItemShowsItsNameWhereItCameFromItsSizeAndWhatIsInIt() {
        show(ready(photo, report))
        compose.onNodeWithText("receipt.jpg").assertExists()
        compose.onNodeWithText("You sent this · 2 KB").assertExists()
        compose.onNodeWithText("A receipt from a bakery.").assertExists()
        compose.onNodeWithText("She made this · 2 KB").assertExists()
    }

    @Test
    fun theFiltersShowHowManyThereAreAndReportTheChoice() {
        val chosen = mutableListOf<LibraryFilter>()
        show(ready(photo, report, zip), LibraryActions(onFilter = { chosen += it }))
        compose.onNodeWithText("✓ All 3").assertExists()
        compose.onNodeWithText("Pictures 1").performClick()
        compose.onNodeWithText("Documents 1").performClick()
        compose.onNodeWithText("Other 1").performClick()
        assertEquals(listOf(LibraryFilter.Images, LibraryFilter.Documents, LibraryFilter.Other), chosen)
    }

    @Test
    fun tappingAnItemOpensItsActionsAndSaveSharesTheFileDetails() {
        val saved = mutableListOf<LibraryItemDto>()
        val selected = mutableListOf<Long?>()
        show(ready(photo, selected = 9), LibraryActions(onSave = { saved += it }, onSelect = { selected += it }))
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithText("receipt.jpg").performClick()
        assertEquals(listOf(photo), saved)
        assertEquals(listOf<Long?>(9L), selected)
        assertEquals("no Share until the screen is given one", 0, compose.onAllNodesWithText("Share").fetchSemanticsNodes().size)
    }

    @Test
    fun shareAppearsWhenTheScreenCanDoIt() {
        val shared = mutableListOf<Long>()
        show(ready(photo, selected = 9), LibraryActions(onShare = { shared += it.id }))
        compose.onNodeWithText("Share").performClick()
        assertEquals(listOf(9L), shared)
    }

    @Test
    fun reviseThisIsHiddenUntilTheScreenCanDoIt() {
        show(ready(report, selected = 8), LibraryActions())
        assertEquals(0, compose.onAllNodesWithText("Revise this").fetchSemanticsNodes().size)
    }

    @Test
    fun reviseThisHandsBackThatFileAndTheDraftNamesIt() {
        val revised = mutableListOf<LibraryItemDto>()
        show(ready(report, selected = 8), LibraryActions(onRevise = { revised += it }))
        compose.onNodeWithText("Revise this").performClick()
        assertEquals(listOf(report), revised)
        assertEquals("Revise \"report.pdf\": ", report.reviseDraft())
    }

    @Test
    fun tappingDeleteAsksToDeleteThatItem() {
        var asked = 0
        show(ready(photo, selected = 9), LibraryActions(onAskDelete = { asked += 1 }))
        compose.onNodeWithText("Delete").performClick()
        assertEquals(1, asked)
    }

    @Test
    fun theDeleteConfirmationSaysItIsForGood() {
        var confirmed = 0
        var kept = 0
        show(ready(photo, selected = 9, confirm = photo), LibraryActions(onConfirmDelete = { confirmed += 1 }, onCancelDelete = { kept += 1 }))
        compose.onNodeWithText("Delete receipt.jpg? It is removed for good.").assertExists()
        compose.onNodeWithText("Keep it").performClick()
        compose.onNodeWithText("Delete").performClick()
        assertEquals(1, kept)
        assertEquals(1, confirmed)
    }

    @Test
    fun anEmptyLibrarySaysHowThingsGetThere() {
        show(ready())
        compose.onNodeWithText("Nothing here yet").assertExists()
    }

    @Test
    fun showOlderAppearsOnlyWhenThereIsMore() {
        var more = 0
        show(LibraryUi.Ready(listOf(photo), LibraryFilter.All, counts, hasMore = true), LibraryActions(onMore = { more += 1 }))
        compose.onNodeWithText("Show older").performScrollTo().performClick()
        assertEquals(1, more)
    }

    @Test
    fun aDocumentShowsItsKindOnABadgeInsteadOfAPicture() {
        show(ready(report))
        compose.onNodeWithText("PDF").assertExists()
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(LibraryUi.Unreachable("I can't reach the server."), LibraryActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }
}
