package ng.spectra.app.ui.me

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeMemoryGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.LessonDto
import ng.spectra.app.data.MemoryCounts
import ng.spectra.app.data.MemoryDto
import ng.spectra.app.data.MemoryResponse
import ng.spectra.app.data.ProfileDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MemoryViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private fun told(id: Long, text: String) = MemoryDto(id, text, source = "owner_told", age = "2 days ago")
    private fun picked(id: Long, text: String, volatile: Boolean = false) = MemoryDto(id, text, source = "auto", age = "today", volatile = volatile)

    private val everything = MemoryResponse(
        profile = listOf(ProfileDto(1, "Lives in Lagos")),
        items = listOf(told(10, "My sister is Ada"), picked(11, "Prefers short answers"), told(12, "Allergic to peanuts"), picked(13, "Is travelling this week", volatile = true)),
        lessons = listOf(LessonDto(5, "preference", "Keep emails to three lines")),
        counts = MemoryCounts(told = 2, auto = 2),
    )

    private fun rig(initial: MemoryResponse = everything): Pair<MemoryViewModel, FakeMemoryGateway> {
        val gateway = FakeMemoryGateway(ApiResult.Ok(initial))
        return MemoryViewModel(gateway, SessionManager(InMemoryTokenStore().also { it.save(session) })) to gateway
    }

    private fun MemoryViewModel.ready() = ui.value as MemoryUi.Ready

    @Test
    fun loadingGroupsWhatIsRememberedBySource() = runTest {
        val (vm, _) = rig()
        vm.load()
        val ready = vm.ready()
        assertEquals(listOf("My sister is Ada", "Allergic to peanuts"), ready.told.map { it.content })
        assertEquals(listOf("Prefers short answers", "Is travelling this week"), ready.picked.map { it.content })
        assertEquals(listOf("Lives in Lagos"), ready.profile.map { it.content })
        assertEquals(listOf("Keep emails to three lines"), ready.lessons.map { it.text })
        assertEquals(MemoryCounts(2, 2), ready.counts)
        assertTrue(ready.picked.last().volatile)
    }

    @Test
    fun anUnreachableServerShowsAMessageAndRetryLoadsAgain() = runTest {
        val (vm, gateway) = rig()
        gateway.memoryResult = ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")
        vm.load()
        assertEquals(MemoryUi.Unreachable("I can't reach the server."), vm.ui.value)
        gateway.memoryResult = ApiResult.Ok(everything)
        vm.retry()
        assertTrue(vm.ui.value is MemoryUi.Ready)
    }

    @Test
    fun anUnauthorizedAnswerSignsThePhoneOut() = runTest {
        val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
        val vm = MemoryViewModel(FakeMemoryGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions)
        vm.load()
        assertNull(sessions.session.value)
    }

    @Test
    fun editingSavesThroughAndReloads() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.startEdit(10)
        assertEquals(Editing(10, "My sister is Ada"), vm.ready().editing)
        vm.onEdit("  My sister is Adaeze  ")
        gateway.memoryResult = ApiResult.Ok(everything.copy(items = listOf(told(10, "My sister is Adaeze"))))
        vm.saveEdit()
        assertEquals(listOf(10L to "My sister is Adaeze"), gateway.edited)
        assertEquals(2, gateway.memoryCalls)
        assertNull(vm.ready().editing)
        assertEquals(listOf("My sister is Adaeze"), vm.ready().told.map { it.content })
    }

    @Test
    fun aBlankEditIsRefusedAndNothingIsSent() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.startEdit(10)
        vm.onEdit("   ")
        vm.saveEdit()
        assertTrue(gateway.edited.isEmpty())
        assertEquals("Say what I should remember, or forget it instead.", vm.ready().error)
        assertEquals(Editing(10, "   "), vm.ready().editing)
    }

    @Test
    fun editingAPickedUpThingIsAllowedToo() = runTest {
        val (vm, _) = rig()
        vm.load()
        vm.startEdit(11)
        assertEquals(Editing(11, "Prefers short answers"), vm.ready().editing)
    }

    @Test
    fun forgettingAsksFirstAndThenDeletesOneAndReloads() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.askForget(12)
        assertEquals(Forget.Memory(12), vm.ready().confirm)
        assertTrue("asking deletes nothing", gateway.forgotten.isEmpty())
        gateway.memoryResult = ApiResult.Ok(everything.copy(items = everything.items.filterNot { it.id == 12L }))
        vm.confirmForget()
        assertEquals(listOf(12L), gateway.forgotten)
        assertNull(vm.ready().confirm)
        assertEquals(listOf("My sister is Ada"), vm.ready().told.map { it.content })
    }

    @Test
    fun cancellingTheConfirmDeletesNothing() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.askForget(12)
        vm.cancel()
        vm.confirmForget()
        assertTrue(gateway.forgotten.isEmpty())
        assertNull(vm.ready().confirm)
    }

    @Test
    fun forgettingEverythingPickedUpAsksFirstThenReportsTheCount() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.askForgetPicked()
        assertEquals(Forget.PickedUp, vm.ready().confirm)
        assertEquals(0, gateway.forgetAutoCalls)
        gateway.forgetAutoResult = ApiResult.Ok(7)
        gateway.memoryResult = ApiResult.Ok(everything.copy(items = everything.items.filter { it.source == "owner_told" }, counts = MemoryCounts(2, 0)))
        vm.confirmForget()
        assertEquals(1, gateway.forgetAutoCalls)
        assertEquals("Forgot 7 things I picked up on my own.", vm.ready().notice)
        assertTrue(vm.ready().picked.isEmpty())
        assertEquals(2, vm.ready().told.size)
    }

    @Test
    fun theForgottenCountReadsRightForOneAndForNone() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        gateway.forgetAutoResult = ApiResult.Ok(1)
        vm.askForgetPicked()
        vm.confirmForget()
        assertEquals("Forgot 1 thing I picked up on my own.", vm.ready().notice)
        gateway.forgetAutoResult = ApiResult.Ok(0)
        vm.askForgetPicked()
        vm.confirmForget()
        assertEquals("There was nothing I had picked up on my own.", vm.ready().notice)
    }

    @Test
    fun forgettingALessonAsksFirstToo() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        vm.askForgetLesson(5)
        assertEquals(Forget.Lesson(5), vm.ready().confirm)
        assertTrue(gateway.lessonsForgotten.isEmpty())
        gateway.memoryResult = ApiResult.Ok(everything.copy(lessons = emptyList()))
        vm.confirmForget()
        assertEquals(listOf(5L), gateway.lessonsForgotten)
        assertTrue(vm.ready().lessons.isEmpty())
    }

    @Test
    fun aFailedDeleteShowsTheServersMessageAndKeepsTheItem() = runTest {
        val (vm, gateway) = rig()
        vm.load()
        gateway.writeResult = ApiResult.Failed(FailureKind.Rejected, "That memory is already gone.")
        vm.askForget(12)
        vm.confirmForget()
        val ready = vm.ready()
        assertEquals("That memory is already gone.", ready.error)
        assertNull(ready.confirm)
        assertEquals(listOf("My sister is Ada", "Allergic to peanuts"), ready.told.map { it.content })
        assertEquals(1, gateway.memoryCalls)
    }

    @Test
    fun aRevokedTokenDuringAWriteSignsThePhoneOut() = runTest {
        val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
        val gateway = FakeMemoryGateway(ApiResult.Ok(everything))
        val vm = MemoryViewModel(gateway, sessions)
        vm.load()
        gateway.writeResult = ApiResult.Failed(FailureKind.Unauthorized, "no")
        vm.askForget(12)
        vm.confirmForget()
        assertNull(sessions.session.value)
    }
}
