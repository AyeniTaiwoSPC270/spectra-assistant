package ng.spectra.app.ui.me

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.PrimaryChannelGateway
import ng.spectra.app.data.PrimaryChannelResponse
import ng.spectra.app.data.PrimaryOptionDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private class FakePin(var state: PrimaryChannelResponse) : PrimaryChannelGateway {
    var refusal: ApiResult.Failed? = null
    val chosen = mutableListOf<String>()
    var failLoad: ApiResult.Failed? = null

    override suspend fun primaryChannel(session: Session): ApiResult<PrimaryChannelResponse> = failLoad ?: ApiResult.Ok(state)

    override suspend fun setPrimaryChannel(session: Session, channel: String): ApiResult<Unit> {
        refusal?.let { return it }
        chosen += channel
        state = state.copy(primary = channel)
        return ApiResult.Ok(Unit)
    }
}

private val telegramPinned = PrimaryChannelResponse(
    "telegram",
    listOf(PrimaryOptionDto("telegram", true), PrimaryOptionDto("whatsapp", false), PrimaryOptionDto("app", true)),
)

@OptIn(ExperimentalCoroutinesApi::class)
class PrimaryChannelViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })

    @Test
    fun itShowsWhereSheStartsThingsAndWhichChannelsAreUp() = runTest {
        val vm = PrimaryChannelViewModel(FakePin(telegramPinned), sessions())
        vm.load()
        val ready = vm.ui.value as PrimaryUi.Ready
        assertEquals("telegram", ready.primary)
        assertEquals(listOf("telegram" to true, "whatsapp" to false, "app" to true), ready.options.map { it.channel to it.connected })
    }

    @Test
    fun choosingAnotherChannelPinsItAndAChannelThatIsDownIsRefusedWithItsReason() = runTest {
        val pin = FakePin(telegramPinned)
        val vm = PrimaryChannelViewModel(pin, sessions())
        vm.load()
        vm.choose("app")
        assertEquals(listOf("app"), pin.chosen)
        assertEquals("app", (vm.ui.value as PrimaryUi.Ready).primary)
        pin.refusal = ApiResult.Failed(FailureKind.Rejected, "whatsapp is not connected right now, so I won't pin it.")
        vm.choose("whatsapp")
        val after = vm.ui.value as PrimaryUi.Ready
        assertEquals("a refused change leaves the pin where it was", "app", after.primary)
        assertEquals("whatsapp is not connected right now, so I won't pin it.", after.error)
        vm.dismiss()
        assertNull((vm.ui.value as PrimaryUi.Ready).error)
    }

    @Test
    fun whenTheServerCannotSayTheSectionStaysOutOfTheWay() = runTest {
        val pin = FakePin(telegramPinned).also { it.failLoad = ApiResult.Failed(FailureKind.Server, "That is not available right now.") }
        val vm = PrimaryChannelViewModel(pin, sessions())
        vm.load()
        assertEquals(PrimaryUi.Hidden, vm.ui.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class PrimaryChannelSectionTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theCurrentChannelIsMarkedInWordsAndTappingAnotherAsksForIt() {
        var chosen: String? = null
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    PrimaryChannelSection(PrimaryUi.Ready("telegram", telegramPinned.options), onChoose = { chosen = it }, onDismiss = {})
                }
            }
        }
        compose.onNodeWithText("WHERE SHE MESSAGES YOU FIRST").assertIsDisplayed()
        compose.onNodeWithText("✓ Telegram").assertIsDisplayed()
        compose.onNodeWithText("This app").performClick()
        assertEquals("app", chosen)
        compose.onNodeWithText("WhatsApp is not connected right now.").assertIsDisplayed()
    }

    @Test
    fun hiddenShowsNothing() {
        compose.setContent { SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { PrimaryChannelSection(PrimaryUi.Hidden, {}, {}) } }
        compose.onNodeWithText("WHERE SHE MESSAGES YOU FIRST").assertDoesNotExist()
    }
}
