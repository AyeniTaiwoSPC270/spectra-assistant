package ng.spectra.app.ui.chat

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.MessageDto
import ng.spectra.app.data.SendResponse
import ng.spectra.app.data.SendState
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ChatViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })

    private fun viewModel(gateway: FakeGateway, sessions: SessionManager = sessions(), teammate: TeammateModel? = null) =
        ChatViewModel(ChatRepository(gateway), sessions, "7", "#jobs", teammate, canGoBack = true)

    @Test
    fun showsTheTitleTheTeammateAndTheMessages() = runTest {
        val gateway = FakeGateway()
        gateway.pages["7"] = mutableListOf(MessageDto(1, "user", null, "hi", 1), MessageDto(2, "assistant", null, "hello", 2))
        val vm = viewModel(gateway, teammate = TeammateModel("scout", 0, 3))
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val ui = vm.ui.value
        assertEquals("#jobs", ui.title)
        assertTrue(ui.canGoBack)
        assertEquals("scout", ui.teammate?.name)
        assertEquals(listOf("hi", "hello"), ui.messages.map { it.text })
        assertEquals(CharState.Idle, ui.avatar)
    }

    @Test
    fun typingAndSendingClearsTheComposerAndSendsTheText() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("Plan Saturday.")
        runCurrent()
        assertEquals("Plan Saturday.", vm.ui.value.composer)
        vm.send()
        runCurrent()
        assertEquals("", vm.ui.value.composer)
        assertEquals(listOf("7" to "Plan Saturday."), gateway.sent)
    }

    @Test
    fun sendingNothingDoesNothing() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("   ")
        vm.send()
        runCurrent()
        assertTrue(gateway.sent.isEmpty())
    }

    @Test
    fun herFaceIsThinkingWhileSheIsAnsweringAndStopSendsTheWord() = runTest {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("go")
        vm.send()
        runCurrent()
        assertTrue(vm.ui.value.waiting)
        assertEquals(CharState.Thinking, vm.ui.value.avatar)
        vm.stop()
        runCurrent()
        assertEquals(listOf("7" to "go", "7" to "stop"), gateway.sent)
    }

    @Test
    fun aFailedSendCanBeRetriedFromTheScreen() = runTest {
        val gateway = FakeGateway()
        gateway.sendResult = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        vm.onText("hello")
        vm.send()
        runCurrent()
        val failed = vm.ui.value.messages.single()
        assertEquals(SendState.Failed, failed.state)
        gateway.sendResult = ApiResult.Ok(SendResponse(true, 1))
        vm.retry(failed.key)
        runCurrent()
        assertEquals(2, gateway.sent.size)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unauthorized, "no")
        val vm = viewModel(gateway, sessions)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }

    @Test
    fun aFailedLoadShowsAsSuchAndNotAsEmpty() = runTest {
        val gateway = FakeGateway()
        gateway.messagesFailure = ApiResult.Failed(FailureKind.Unreachable, "no")
        val vm = viewModel(gateway)
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(vm.ui.value.loadFailed)
        assertFalse(vm.ui.value.loading)
    }
}
