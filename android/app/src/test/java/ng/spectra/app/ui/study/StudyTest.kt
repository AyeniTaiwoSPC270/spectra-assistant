package ng.spectra.app.ui.study

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeStudyGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.StudyCourseDto
import ng.spectra.app.data.StudyExamDto
import ng.spectra.app.data.StudyResponse
import ng.spectra.app.data.StudySessionDto
import ng.spectra.app.data.StudySlotDto
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val mth = StudyCourseDto("MTH 301", "Real analysis")
private val sta = StudyCourseDto("STA 312")
private val full = StudyResponse(
    courses = listOf(mth, sta),
    exams = listOf(StudyExamDto("MTH 301", "2099-01-14")),
    slots = listOf(StudySlotDto("MTH 301", 1, 8, 10)),
    dueCards = 3,
    plan = listOf(StudySessionDto("MTH 301", 1_800_000_000_000, 1_800_003_600_000)),
)

@OptIn(ExperimentalCoroutinesApi::class)
class StudyViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun ready(vm: StudyViewModel) = vm.ui.value as StudyUi.Ready

    @Test
    fun loadingShowsWhatIsStoredAndAFailureShowsTheMessage() = runTest {
        val vm = StudyViewModel(FakeStudyGateway(full), sessions())
        vm.load()
        assertEquals(full, ready(vm).data)
        val broken = StudyViewModel(FakeStudyGateway().also { it.failure = ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.") }, sessions())
        broken.load()
        assertEquals(StudyUi.Unreachable("I can't reach the server."), broken.ui.value)
    }

    @Test
    fun addingACourseAnExamAndALectureSendsThemAndShowsTheResult() = runTest {
        val gateway = FakeStudyGateway()
        val vm = StudyViewModel(gateway, sessions())
        vm.load()
        vm.addCourse("csc 305", "Operating systems")
        vm.addExam("CSC 305", "2099-02-01")
        vm.addSlot("CSC 305", 2, 10, 12)
        assertEquals(listOf("csc 305" to "Operating systems"), gateway.courses)
        assertEquals(listOf("CSC 305" to "2099-02-01"), gateway.exams)
        assertEquals(listOf(listOf<Any?>("CSC 305", 2, 10, 12)), gateway.slots)
        assertEquals(1, ready(vm).data.courses.size)
        assertEquals(1, ready(vm).data.exams.size)
        assertEquals(1, ready(vm).data.slots.size)
        assertNull(ready(vm).error)
    }

    @Test
    fun aRefusalFromTheServerIsShownAndNothingIsHidden() = runTest {
        val gateway = FakeStudyGateway(full)
        val vm = StudyViewModel(gateway, sessions())
        vm.load()
        gateway.failure = ApiResult.Failed(FailureKind.Rejected, "Give the exam date as YYYY-MM-DD.")
        vm.addExam("MTH 301", "next month")
        assertEquals("Give the exam date as YYYY-MM-DD.", ready(vm).error)
        assertEquals("what was stored is still shown", full, ready(vm).data)
        vm.dismiss()
        assertNull(ready(vm).error)
    }

    @Test
    fun forgettingACourseAsksFirstAndThenTakesItsExamsAndLecturesWithIt() = runTest {
        val gateway = FakeStudyGateway(full)
        val vm = StudyViewModel(gateway, sessions())
        vm.load()
        vm.askForget("MTH 301")
        assertEquals("MTH 301", ready(vm).confirmForget)
        assertTrue("asking changes nothing", gateway.forgotten.isEmpty())
        vm.cancelForget()
        assertNull(ready(vm).confirmForget)
        vm.askForget("MTH 301")
        vm.confirmForget()
        assertEquals(listOf("MTH 301"), gateway.forgotten)
        assertEquals(listOf("STA 312"), ready(vm).data.courses.map { it.code })
        assertTrue(ready(vm).data.exams.isEmpty() && ready(vm).data.slots.isEmpty())
        assertNull(ready(vm).confirmForget)
    }

    @Test
    fun hoursAreCheckedBeforeAnythingIsSent() = runTest {
        val gateway = FakeStudyGateway(full)
        val vm = StudyViewModel(gateway, sessions())
        vm.load()
        vm.addSlot("MTH 301", 1, 10, 8)
        vm.addSlot("MTH 301", 9, 8, 10)
        vm.addSlot("MTH 301", 1, -1, 3)
        assertTrue(gateway.slots.isEmpty())
        assertEquals("That lecture time does not make sense.", ready(vm).error)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class StudyScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: StudyUi, actions: StudyActions = StudyActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { StudyScreen(ui, actions) }
            }
        }
    }

    @Test
    fun anEmptyStudyAreaInvitesTheOwnerToTellHerOrAddByHand() {
        show(StudyUi.Ready(StudyResponse()))
        compose.onNodeWithText("Nothing stored yet").assertIsDisplayed()
    }

    @Test
    fun itShowsTheCoursesExamsLecturesAndThePlan() {
        show(StudyUi.Ready(full))
        compose.onNodeWithText("MTH 301 · Real analysis").assertIsDisplayed()
        compose.onNodeWithText("Exam 2099-01-14").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Monday 8:00 to 10:00").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("3 flashcards due").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun addingACourseCallsBackWithWhatWasTyped() {
        var added: Pair<String, String>? = null
        show(StudyUi.Ready(StudyResponse()), StudyActions(onAddCourse = { code, title -> added = code to title }))
        compose.onNodeWithContentDescription("Course code").performScrollTo().performTextInput("STA 312")
        compose.onNodeWithContentDescription("Course name").performScrollTo().performTextInput("Probability")
        compose.onNodeWithText("Add course").performScrollTo().performClick()
        assertEquals("STA 312" to "Probability", added)
    }

    @Test
    fun forgettingAsksBeforeAnythingIsRemoved() {
        var asked: String? = null
        show(StudyUi.Ready(full), StudyActions(onAskForget = { asked = it }))
        compose.onNodeWithContentDescription("Forget MTH 301").performScrollTo().performClick()
        assertEquals("MTH 301", asked)
    }

    @Test
    fun theConfirmationSaysWhatWillGoAndOnlyForgetItRemovesIt() {
        var confirmed = false
        show(StudyUi.Ready(full, confirmForget = "MTH 301"), StudyActions(onConfirmForget = { confirmed = true }))
        compose.onNodeWithText("Forget MTH 301 and its exams and lectures? This can't be undone.").performScrollTo().assertIsDisplayed()
        assertTrue(!confirmed)
        compose.onNodeWithText("Forget it").performScrollTo().performClick()
        assertTrue(confirmed)
    }
}
