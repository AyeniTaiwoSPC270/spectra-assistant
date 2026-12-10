package ng.spectra.app.ui.computer

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.BrowserState
import ng.spectra.app.data.ComputerShot
import ng.spectra.app.data.ComputerStateDto
import ng.spectra.app.data.ControlResponse
import ng.spectra.app.data.DesktopState
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeComputerGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.TeachResult
import ng.spectra.app.data.TeachingState
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.theme.SpectraTheme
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

private const val TAILNET = "http://100.98.84.88:6080/vnc.html?autoconnect=1"

class ViewerAddressTest {
    @Test
    fun anAddressOnHisOwnNetworkOrOverHttpsIsAllowed() {
        assertTrue(ViewerAddress.allowed(TAILNET))
        assertTrue(ViewerAddress.allowed("https://spectra.tail1234.ts.net/vnc.html"))
        assertTrue(ViewerAddress.allowed("https://example.com/vnc.html"))
        assertTrue(ViewerAddress.allowed("http://192.168.1.20:6080/"))
    }

    @Test
    fun everythingElseIsRefused() {
        for (bad in listOf(
            "http://example.com/vnc.html",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "http://127.0.0.1:6080/vnc.html",
            "http://localhost:6080/",
            "100.98.84.88:6080",
            "http://user:pass@100.98.84.88/",
            "",
            "ftp://100.98.84.88/",
        )) assertFalse(bad, ViewerAddress.allowed(bad))
    }

    @Test
    fun theHostIsWhatTheViewerStaysOn() {
        assertEquals("100.98.84.88", ViewerAddress.hostOf(TAILNET))
        assertNull(ViewerAddress.hostOf("not a url"))
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class ComputerViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun ready(vm: ComputerViewModel) = vm.ui.value as ComputerUi.Ready
    private fun gateway(state: ComputerStateDto = ComputerStateDto(BrowserState(true))) = FakeComputerGateway(ApiResult.Ok(state))
    private fun vm(gateway: FakeComputerGateway = gateway()) = ComputerViewModel(gateway, sessions())

    @Test
    fun loadingShowsTheStateAndAFailureShowsTheMessage() = runTest {
        val vm = vm()
        vm.load()
        assertTrue(ready(vm).state.browser.running)
        val other = ComputerViewModel(FakeComputerGateway(ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server.")), sessions())
        other.load()
        assertEquals(ComputerUi.Unreachable("I can't reach the server."), other.ui.value)
    }

    @Test
    fun watchingLooksAtOnceThenEveryFewSecondsAndStopsWhenToldTo() = runTest {
        val gateway = gateway().apply { shotResult = ApiResult.Ok(ComputerShot(byteArrayOf(1, 2), 3)) }
        val vm = vm(gateway)
        vm.load()
        vm.startWatching()
        assertEquals(1, gateway.shotCalls)
        assertEquals(3, ready(vm).shotAge)
        assertTrue(ready(vm).shot!!.contentEquals(byteArrayOf(1, 2)))
        advanceTimeBy(POLL_MS + 1)
        runCurrent()
        assertEquals(2, gateway.shotCalls)
        vm.stopWatching()
        advanceTimeBy(POLL_MS * 5)
        runCurrent()
        assertEquals("nothing is asked for once looking stops", 2, gateway.shotCalls)
    }

    @Test
    fun startingToWatchTwiceStartsOneLoop() = runTest {
        val gateway = gateway().apply { shotResult = ApiResult.Ok(ComputerShot(byteArrayOf(1), 0)) }
        val vm = vm(gateway)
        vm.load()
        vm.startWatching()
        vm.startWatching()
        assertEquals(1, gateway.shotCalls)
        vm.stopWatching()
    }

    @Test
    fun noStillMeansSheIsNotUsingTheBrowserAndAFailedLookKeepsTheLastStill() = runTest {
        val gateway = gateway().apply { shotResult = ApiResult.Ok(ComputerShot(byteArrayOf(7), 0)) }
        val vm = vm(gateway)
        vm.load()
        vm.startWatching()
        gateway.shotResult = ApiResult.Failed(FailureKind.Unreachable, "No signal.")
        advanceTimeBy(POLL_MS + 1)
        runCurrent()
        assertTrue("a failed look keeps the last still", ready(vm).shot!!.contentEquals(byteArrayOf(7)))
        assertNull(ready(vm).error)
        gateway.shotResult = ApiResult.Failed(FailureKind.Rejected, "She isn't using the browser right now.", NO_SHOT_CODE)
        advanceTimeBy(POLL_MS + 1)
        runCurrent()
        assertNull(ready(vm).shot)
        assertTrue(ready(vm).noShot)
        vm.stopWatching()
    }

    @Test
    fun aRevokedTokenWhileWatchingSignsThePhoneOut() = runTest {
        val sessions = sessions()
        val gateway = gateway().apply { shotResult = ApiResult.Failed(FailureKind.Unauthorized, "no") }
        val vm = ComputerViewModel(gateway, sessions)
        vm.load()
        vm.startWatching()
        assertNull(sessions.session.value)
        vm.stopWatching()
    }

    @Test
    fun takingControlOpensTheViewerOnlyForAnAddressThatPassesTheCheck() = runTest {
        val gateway = gateway()
        val vm = vm(gateway)
        vm.load()
        vm.control()
        assertEquals("http://100.98.84.88:6080/vnc.html", ready(vm).controlUrl)
        assertEquals("She can't see what you type here.", ready(vm).note)
        vm.release()
        assertNull(ready(vm).controlUrl)

        gateway.controlResult = ApiResult.Ok(ControlResponse("http://example.com/vnc.html", reachable = true, note = "She can't see what you type here."))
        vm.control()
        assertNull(ready(vm).controlUrl)
        assertEquals("That address is not one I will open here.", ready(vm).note)
    }

    @Test
    fun anAddressThatOnlyWorksOnTheServerExplainsWhyAndOpensNothing() = runTest {
        val gateway = gateway().apply { controlResult = ApiResult.Ok(ControlResponse("http://127.0.0.1:6080/vnc.html", reachable = false, note = "Set SPECTRA_DESKTOP_PUBLIC_URL.")) }
        val vm = vm(gateway)
        vm.load()
        vm.control()
        assertNull(ready(vm).controlUrl)
        assertEquals("Set SPECTRA_DESKTOP_PUBLIC_URL.", ready(vm).note)
    }

    @Test
    fun noDesktopSetUpIsSaidInTheServersWords() = runTest {
        val gateway = gateway().apply { controlResult = ApiResult.Failed(FailureKind.Server, "I have no virtual desktop set up on this server.", "DESKTOP_NOT_CONFIGURED") }
        val vm = vm(gateway)
        vm.load()
        vm.control()
        assertEquals("I have no virtual desktop set up on this server.", ready(vm).error)
        assertFalse(ready(vm).busy)
    }

    @Test
    fun stillsAreNotAskedForWhileTheScreenIsTakenOver() = runTest {
        val gateway = gateway().apply { shotResult = ApiResult.Ok(ComputerShot(byteArrayOf(1), 0)) }
        val vm = vm(gateway)
        vm.load()
        vm.control()
        vm.startWatching()
        assertEquals("the viewer is live, so no still is needed", 0, gateway.shotCalls)
        vm.release()
        advanceTimeBy(POLL_MS + 1)
        runCurrent()
        assertTrue(gateway.shotCalls >= 1)
        vm.stopWatching()
    }

    @Test
    fun aFailedReleaseKeepsTheViewerSoHeCanTryAgain() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Server, "Something went wrong.") }
        val vm = vm(gateway)
        vm.load()
        vm.control()
        vm.release()
        assertEquals("http://100.98.84.88:6080/vnc.html", ready(vm).controlUrl)
        assertEquals("Something went wrong.", ready(vm).error)
    }

    @Test
    fun teachingStartsThenAsksForANameThenSavesAndHandsOverTheRoutine() = runTest {
        val gateway = gateway().apply { teachStopResult = ApiResult.Ok(TeachResult(7, 3)) }
        val vm = vm(gateway)
        vm.load()
        vm.control()
        vm.startTeach()
        assertEquals(1, gateway.teachStarts)
        assertTrue(ready(vm).teaching)
        vm.startTeach()
        assertEquals("already teaching", 1, gateway.teachStarts)
        vm.askStopTeach()
        assertTrue(ready(vm).askName)
        vm.onTeachName("  Check my balance  ")
        vm.stopTeach()
        assertEquals(listOf("Check my balance"), gateway.teachStops)
        assertFalse(ready(vm).teaching)
        assertFalse(ready(vm).askName)
        assertEquals(7L, ready(vm).savedRoutine)
        vm.consumeSaved()
        assertNull(ready(vm).savedRoutine)
    }

    @Test
    fun aNameThatIsTooShortIsRefusedHereAndNothingIsSent() = runTest {
        val gateway = gateway()
        val vm = vm(gateway)
        vm.load()
        vm.startTeach()
        vm.askStopTeach()
        vm.onTeachName("x")
        vm.stopTeach()
        assertTrue(gateway.teachStops.isEmpty())
        assertEquals("Give it a name of a few letters, so you can find it in Routines.", ready(vm).error)
        assertTrue("still recording", ready(vm).teaching)
    }

    @Test
    fun keepingGoingClosesTheNameBoxAndStaysRecording() = runTest {
        val vm = vm()
        vm.load()
        vm.startTeach()
        vm.askStopTeach()
        vm.cancelName()
        assertFalse(ready(vm).askName)
        assertTrue(ready(vm).teaching)
    }

    @Test
    fun nothingRecordedEndsTheSessionAndSaysSo() = runTest {
        val gateway = gateway().apply { teachStopResult = ApiResult.Failed(FailureKind.Rejected, "I did not see anything I could write down.", "NOTHING_RECORDED") }
        val vm = vm(gateway)
        vm.load()
        vm.startTeach()
        vm.askStopTeach()
        vm.onTeachName("Empty one")
        vm.stopTeach()
        assertFalse(ready(vm).teaching)
        assertEquals("I did not see anything I could write down.", ready(vm).error)
        assertNull(ready(vm).savedRoutine)
    }

    @Test
    fun aRecordingStillRunningOnTheServerIsPickedUpWhenTheScreenOpens() = runTest {
        val vm = vm(gateway(ComputerStateDto(BrowserState(true), DesktopState(true, TAILNET, true), TeachingState(true, 4))))
        vm.load()
        assertTrue(ready(vm).teaching)
    }

    @Test
    fun theStateNeverPrintsAStill() = runTest {
        val gateway = gateway().apply { shotResult = ApiResult.Ok(ComputerShot(byteArrayOf(1, 2, 3), 0)) }
        val vm = vm(gateway)
        vm.load()
        vm.startWatching()
        assertFalse(vm.ui.value.toString().contains("[B@"))
        vm.stopWatching()
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        ComputerViewModel(FakeComputerGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ComputerScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun ready(
        desktopRunning: Boolean = false,
        browserRunning: Boolean = true,
        noShot: Boolean = false,
        controlUrl: String? = null,
        note: String? = null,
        teaching: Boolean = false,
        askName: Boolean = false,
        name: String = "",
        saved: Long? = null,
        error: String? = null,
    ) = ComputerUi.Ready(
        ComputerStateDto(BrowserState(browserRunning), DesktopState(desktopRunning, null, desktopRunning)),
        noShot = noShot, controlUrl = controlUrl, note = note, teaching = teaching, askName = askName, teachName = name, savedRoutine = saved, error = error,
    )

    private fun show(ui: ComputerUi, actions: ComputerActions = ComputerActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    ComputerScreen(ui, actions, viewer = { SText("viewer of $it") })
                }
            }
        }
    }

    @Test
    fun theStatusLineSaysWhatHerComputerIsDoingAndWhatHeIsDoing() {
        assertEquals("Her computer is quiet.", computerStatus(ready(browserRunning = false)).second)
        assertEquals("Her browser is open.", computerStatus(ready()).second)
        assertEquals("Her screen is on and her browser is closed.", computerStatus(ready(desktopRunning = true, browserRunning = false)).second)
        assertEquals("You have her screen.", computerStatus(ready(desktopRunning = true, controlUrl = "http://100.98.84.88:6080/x")).second)
        assertEquals("You have her screen, and she is writing down what you do.", computerStatus(ready(desktopRunning = true, controlUrl = "http://100.98.84.88:6080/x", teaching = true)).second)
    }

    @Test
    fun theStatusLineIsShownAboveThePreview() {
        show(ready(browserRunning = false))
        compose.onNodeWithText("Her computer is quiet.").assertExists()
    }

    @Test
    fun withNoStillItSaysSheIsNotUsingTheBrowser() {
        show(ready(browserRunning = false))
        compose.onNodeWithText("She isn't using the browser right now.").assertExists()
        compose.onNodeWithText("Take control to sign in").assertExists()
    }

    @Test
    fun takingControlIsOneTapAndSaysSheCannotSeeWhatHeTypes() {
        var taken = 0
        show(ready(), ComputerActions(onControl = { taken += 1 }))
        compose.onNodeWithText("Take over her screen to sign in somewhere. She can't see what you type, and she keeps the sign-in afterwards.").assertExists()
        compose.onNodeWithText("Take control to sign in").performClick()
        assertEquals(1, taken)
    }

    @Test
    fun anAddressThatOnlyWorksOnTheServerShowsItsExplanation() {
        show(ready(note = "Set SPECTRA_DESKTOP_PUBLIC_URL to an address your phone can open."))
        compose.onNodeWithText("Set SPECTRA_DESKTOP_PUBLIC_URL to an address your phone can open.").assertExists()
    }

    @Test
    fun anOpenScreenOffersToOpenItAgainOrHandItBack() {
        val log = mutableListOf<String>()
        show(ready(desktopRunning = true), ComputerActions(onControl = { log += "open" }, onRelease = { log += "back" }))
        compose.onNodeWithText("Open her screen").performClick()
        compose.onNodeWithText("Hand it back").performClick()
        assertEquals(listOf("open", "back"), log)
    }

    @Test
    fun whileControllingThePrivacyLineAndTheViewerAreShownWithDone() {
        var done = 0
        show(ready(controlUrl = TAILNET), ComputerActions(onRelease = { done += 1 }))
        compose.onNodeWithText(PRIVACY_LINE).assertExists()
        compose.onNodeWithText("viewer of $TAILNET").assertExists()
        compose.onNodeWithText("Done").performClick()
        assertEquals(1, done)
        assertEquals("the still is not drawn while the screen is live", 0, compose.onAllNodesWithText("HER BROWSER").fetchSemanticsNodes().size)
    }

    @Test
    fun teachingIsOfferedWhileControllingAndSaysApprovalComesFirst() {
        var taught = 0
        show(ready(controlUrl = TAILNET), ComputerActions(onTeach = { taught += 1 }))
        compose.onNodeWithText("Do a task once and she writes it down as a routine. You approve it before she can ever run it.").performScrollTo().assertExists()
        compose.onNodeWithText("Teach her this").performScrollTo().performClick()
        assertEquals(1, taught)
    }

    @Test
    fun whileRecordingItSaysSoAndOffersToStopAndSave() {
        var stopped = 0
        show(ready(controlUrl = TAILNET, teaching = true), ComputerActions(onAskStopTeach = { stopped += 1 }))
        compose.onNodeWithText("Recording what you do. Do the task once, then stop.").performScrollTo().assertExists()
        compose.onNodeWithText("Stop and save").performScrollTo().performClick()
        assertEquals(1, stopped)
    }

    @Test
    fun theNameBoxPromisesNothingSecretIsWrittenDown() {
        val log = mutableListOf<String>()
        show(ready(controlUrl = TAILNET, teaching = true, askName = true), ComputerActions(onSaveTeach = { log += "save" }, onCancelName = { log += "keep going" }))
        compose.onNodeWithText("Passwords, codes and card details are never written down: it only notes that you type them yourself.").performScrollTo().assertExists()
        compose.onNodeWithText("Keep going").performScrollTo().performClick()
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals(listOf("keep going", "save"), log)
    }

    @Test
    fun aSavedRoutineSaysWhereToApproveIt() {
        var opened = 0
        show(ready(saved = 7), ComputerActions(onOpenRoutines = { opened += 1 }))
        compose.onNodeWithText("Saved for your approval in Routines.").assertExists()
        compose.onNodeWithText("She cannot run it until you approve it.").assertExists()
        compose.onNodeWithText("Open Routines").performClick()
        assertEquals(1, opened)
    }

    @Test
    fun anErrorShowsAndCanBeDismissed() {
        var dismissed = 0
        show(ready(error = "Something went wrong."), ComputerActions(onDismiss = { dismissed += 1 }))
        compose.onNodeWithText("Something went wrong.").assertExists()
        compose.onNodeWithText("Dismiss").performClick()
        assertEquals(1, dismissed)
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(ComputerUi.Unreachable("I can't reach the server."), ComputerActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }

    @Test
    fun theAgeOfAStillIsInWords() {
        assertEquals("just now", ageLine(0))
        assertEquals("just now", ageLine(1))
        assertEquals("12 seconds ago", ageLine(12))
        assertEquals("3 minutes ago", ageLine(190))
    }
}
