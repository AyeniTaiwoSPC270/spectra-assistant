package ng.spectra.app.ui.apps

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AppDto
import ng.spectra.app.data.AppsResponse
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeControlGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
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

private val mail = AppDto("mail", "Mail", connected = true, via = "env", ceiling = "act")
private val notionOff = AppDto("notion", "Notion", connected = false, via = "connection", ceiling = "read", provider = "notion", tokenEntry = true)
private val githubOn = AppDto("github", "GitHub", connected = true, via = "connection", ceiling = "act", provider = "github", tokenEntry = true)
private val calendarOff = AppDto("calendar", "Calendar", connected = false, via = "connection", ceiling = "act", provider = "google", tokenEntry = false)
private val calendarOn = calendarOff.copy(connected = true)
private val browserOff = AppDto("browser", "Her browser", connected = false, via = "builtin", ceiling = "act")
private val apps = listOf(mail, notionOff, githubOn, calendarOff, browserOff)

@OptIn(ExperimentalCoroutinesApi::class)
class AppsViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun gateway() = FakeControlGateway(appsResult = ApiResult.Ok(AppsResponse(apps)))
    private fun ready(vm: AppsViewModel) = vm.ui.value as AppsUi.Ready

    @Test
    fun loadingShowsTheAppsAndAFailureShowsTheMessage() = runTest {
        val vm = AppsViewModel(gateway(), sessions())
        vm.load()
        assertEquals(apps, ready(vm).items)
        val failing = FakeControlGateway(appsResult = ApiResult.Failed(FailureKind.Unreachable, "I can't reach the server."))
        val other = AppsViewModel(failing, sessions())
        other.load()
        assertEquals(AppsUi.Unreachable("I can't reach the server."), other.ui.value)
    }

    @Test
    fun changingHowFarSheMayGoUpdatesThatAppOnly() = runTest {
        val gateway = gateway()
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.setCeiling("mail", "draft")
        assertEquals(listOf("mail" to "draft"), gateway.ceilingsSet)
        assertEquals("draft", ready(vm).items.first { it.id == "mail" }.ceiling)
        assertEquals("act", ready(vm).items.first { it.id == "github" }.ceiling)
        vm.setCeiling("mail", "draft")
        assertEquals(1, gateway.ceilingsSet.size)
    }

    @Test
    fun aRefusedCeilingKeepsTheAppAndShowsWhy() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Rejected, "I do not know that app.") }
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.setCeiling("mail", "read")
        assertEquals("act", ready(vm).items.first { it.id == "mail" }.ceiling)
        assertEquals("I do not know that app.", ready(vm).error)
        vm.dismissError()
        assertNull(ready(vm).error)
    }

    @Test
    fun onlyAppsThatTakeATokenOpenTheTokenField() = runTest {
        val vm = AppsViewModel(gateway(), sessions())
        vm.load()
        vm.openToken(calendarOff)
        assertNull(ready(vm).tokenFor)
        vm.openToken(mail)
        assertNull(ready(vm).tokenFor)
        vm.openToken(notionOff)
        assertEquals("notion", ready(vm).tokenFor?.id)
    }

    @Test
    fun aTooShortTokenIsRefusedHereAndNothingIsSent() = runTest {
        val gateway = gateway()
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.openToken(notionOff)
        vm.onToken("abc")
        vm.saveToken()
        assertTrue(gateway.tokensSaved.isEmpty())
        assertEquals("That does not look like a token. Paste the whole thing.", ready(vm).error)
    }

    @Test
    fun aGoodTokenIsSentOnceReadsTheAppsAgainAndIsGoneFromTheScreen() = runTest {
        val gateway = gateway()
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.openToken(notionOff)
        vm.onToken("  secret-token-value  ")
        assertFalse("a token never appears in the printed state", vm.ui.value.toString().contains("secret-token-value"))
        vm.saveToken()
        assertEquals(listOf("notion" to "secret-token-value"), gateway.tokensSaved)
        assertEquals(2, gateway.appsCalls)
        assertNull(ready(vm).tokenFor)
        assertEquals("", ready(vm).token)
    }

    @Test
    fun aTokenTheServerRefusesStaysInTheBoxWithTheReason() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Rejected, "That token does not look right.") }
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.openToken(notionOff)
        vm.onToken("secret-token-value")
        vm.saveToken()
        assertEquals("notion", ready(vm).tokenFor?.id)
        assertEquals("That token does not look right.", ready(vm).error)
        assertFalse(ready(vm).busy)
        vm.cancelToken()
        assertNull(ready(vm).tokenFor)
        assertEquals("", ready(vm).token)
    }

    @Test
    fun disconnectingAsksFirstAndOnlyForAppsWithAnAccount() = runTest {
        val gateway = gateway()
        val vm = AppsViewModel(gateway, sessions())
        vm.load()
        vm.askDisconnect(mail)
        assertNull(ready(vm).confirmDisconnect)
        vm.askDisconnect(githubOn)
        assertEquals("github", ready(vm).confirmDisconnect?.id)
        vm.cancelDisconnect()
        assertTrue(gateway.connectionsRemoved.isEmpty())
        vm.askDisconnect(githubOn)
        vm.confirmDisconnect()
        assertEquals(listOf("github"), gateway.connectionsRemoved)
        assertEquals(2, gateway.appsCalls)
        assertNull(ready(vm).confirmDisconnect)
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        AppsViewModel(FakeControlGateway(appsResult = ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AppsScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(ui: AppsUi, actions: AppsActions = AppsActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { AppsScreen(ui, actions) }
            }
        }
    }

    @Test
    fun anAppSaysHowItIsConnectedAndOffersFourLevelsWithTheChosenOneTicked() {
        show(AppsUi.Ready(listOf(mail)))
        compose.onNodeWithText("Connected, set up on the server").assertExists()
        compose.onNodeWithText("Read only").assertExists()
        compose.onNodeWithText("Draft only").assertExists()
        compose.onNodeWithText("Ask first").assertExists()
        compose.onNodeWithText("✓ Act").assertExists()
    }

    @Test
    fun anAppSignedInThroughTheAppSaysSo() {
        show(AppsUi.Ready(listOf(githubOn)))
        compose.onNodeWithText("Connected, signed in through the app").assertExists()
    }

    @Test
    fun anAppOnTheServerSaysSoAndGoogleSaysHowToConnect() {
        show(AppsUi.Ready(listOf(browserOff, calendarOff)))
        compose.onNodeWithText("Set this up on the server.").assertExists()
        compose.onNodeWithText("Connect it from chat: send /connect google.").assertExists()
        assertEquals("no token button for Google", 0, compose.onAllNodesWithText("Connect").fetchSemanticsNodes().size)
    }

    @Test
    fun anAppThatTakesATokenOffersConnectAndAConnectedOneReplaceOrDisconnect() {
        val opened = mutableListOf<String>()
        val asked = mutableListOf<String>()
        show(AppsUi.Ready(listOf(notionOff, githubOn)), AppsActions(onOpenToken = { opened += it.id }, onAskDisconnect = { asked += it.id }))
        compose.onNodeWithText("Connect").performClick()
        compose.onNodeWithText("Replace token").performScrollTo().performClick()
        compose.onNodeWithText("Disconnect").performScrollTo().performClick()
        assertEquals(listOf("notion", "github"), opened)
        assertEquals(listOf("github"), asked)
    }

    @Test
    fun tappingALevelReportsTheAppAndTheLevel() {
        val chosen = mutableListOf<Pair<String, String>>()
        show(AppsUi.Ready(listOf(mail)), AppsActions(onCeiling = { id, level -> chosen += id to level }))
        compose.onNodeWithText("Draft only").performClick()
        assertEquals(listOf("mail" to "draft"), chosen)
    }

    @Test
    fun theTokenFieldIsMaskedSaysItIsNeverShownAgainAndHasSaveAndCancel() {
        var saved = 0
        var cancelled = 0
        show(AppsUi.Ready(listOf(notionOff), tokenFor = notionOff, token = "hunter2hunter2"), AppsActions(onSaveToken = { saved += 1 }, onCancelToken = { cancelled += 1 }))
        compose.onNodeWithContentDescription("Paste the token").assertExists()
        assertEquals("the typed text is masked on screen", 0, compose.onAllNodesWithText("hunter2hunter2").fetchSemanticsNodes().size)
        compose.onNodeWithText("It goes to your server and is never shown again.").assertExists()
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(1, saved)
        assertEquals(1, cancelled)
    }

    @Test
    fun disconnectingAsksOnceMoreAndNamesTheApp() {
        var confirmed = 0
        show(AppsUi.Ready(listOf(githubOn), confirmDisconnect = githubOn), AppsActions(onConfirmDisconnect = { confirmed += 1 }))
        compose.onNodeWithText("Disconnect GitHub? She loses its sign-in until you connect it again.").assertExists()
        compose.onNodeWithText("Disconnect").performClick()
        assertEquals(1, confirmed)
    }

    @Test
    fun aConnectedGoogleOffersDisconnect() {
        show(AppsUi.Ready(listOf(calendarOn)))
        compose.onNodeWithText("Disconnect").assertExists()
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(AppsUi.Unreachable("I can't reach the server."), AppsActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }
}
