package ng.spectra.app.ui.chats

import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatCreatedDto
import ng.spectra.app.data.ChatPatchedDto
import ng.spectra.app.data.ChatSummaryDto
import ng.spectra.app.data.FakeChatsGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ChatsViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel 8")
    private val gateway = FakeChatsGateway(mutableListOf(ChatSummaryDto("general", "Main", pinned = true, main = true), ChatSummaryDto("1", "Exam prep")))
    private val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })

    // searchDelayMs = 0: the pause after a key is a real delay, which a test should not wait for.
    private fun vm() = ChatsViewModel(gateway, sessions, searchDelayMs = 0)

    @Test
    fun loadFillsTheHistory() {
        val vm = vm()
        vm.load()
        assertEquals(listOf("general", "1"), vm.ui.value.items.map { it.id })
        assertFalse(vm.ui.value.loading)
        assertFalse(vm.ui.value.failed)
    }

    @Test
    fun aSearchIsSentToTheServerAndKeepsTheQueryOnScreen() {
        val vm = vm()
        vm.load()
        vm.onQuery("exam")
        assertEquals("exam", vm.ui.value.query)
        assertTrue(vm.ui.value.searching)
        assertEquals(listOf("1"), vm.ui.value.items.map { it.id })
        vm.onQuery("")
        assertEquals(listOf("general", "1"), vm.ui.value.items.map { it.id })
    }

    @Test
    fun startingAChatHandsBackTheNewChatAndRefreshesTheHistory() {
        val vm = vm()
        vm.load()
        var made: ChatCreatedDto? = null
        vm.create(incognito = false) { made = it }
        assertEquals("2", made?.id)
        assertTrue(vm.ui.value.items.any { it.id == "2" })
    }

    @Test
    fun anIncognitoChatIsNeverInTheHistory() {
        val vm = vm()
        vm.load()
        var made: ChatCreatedDto? = null
        vm.create(incognito = true) { made = it }
        assertTrue(made!!.incognito)
        assertTrue(vm.ui.value.items.none { it.id.startsWith("i-") })
        assertFalse("an incognito chat does not even ask for a new list", gateway.calls.drop(1).any { it.startsWith("chats:") })
    }

    @Test
    fun aFailedStartTellsThePersonAndOpensNothing() {
        gateway.failWith = ApiResult.Failed(FailureKind.Unreachable, "no network")
        val vm = vm()
        var opened = false
        var failed = false
        vm.create(incognito = false, onFailed = { failed = true }) { opened = true }
        assertFalse(opened)
        assertTrue(failed)
        assertNotNull(vm.ui.value.notice)
        vm.dismissNotice()
        assertNull(vm.ui.value.notice)
    }

    @Test
    fun renamePinAndDeleteChangeTheListAndABlankNameIsNotSent() {
        val vm = vm()
        vm.load()
        vm.rename("1", "   ")
        assertTrue(gateway.calls.none { it.startsWith("rename") })
        vm.rename("1", "  Finals  ")
        assertEquals("Finals", vm.ui.value.items.first { it.id == "1" }.title)
        vm.pin("1", true)
        assertTrue(vm.ui.value.items.first { it.id == "1" }.pinned)
        var gone = false
        vm.delete("1") { gone = true }
        assertTrue(gone)
        assertTrue(vm.ui.value.items.none { it.id == "1" })
    }

    @Test
    fun aDeleteOfSomethingAlreadyGoneStillClosesTheScreenThatShowedIt() {
        gateway.failWith = ApiResult.Failed(FailureKind.Rejected, "gone", code = "NO_CHANNEL")
        val vm = vm()
        var gone = false
        vm.delete("9") { gone = true }
        assertTrue(gone)
        assertNull("it was not an error", vm.ui.value.notice)
    }

    @Test
    fun aRefusedTokenSignsThePhoneOut() {
        gateway.failWith = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val vm = vm()
        vm.load()
        assertNull(sessions.session.value)
    }
}
