package ng.spectra.app.ui.me

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.StyleGuideDto
import ng.spectra.app.data.TasteGateway
import ng.spectra.app.data.TasteResponse
import ng.spectra.app.data.TraitDto
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private class FakeTaste(var result: ApiResult<TasteResponse>) : TasteGateway {
    override suspend fun taste(session: Session): ApiResult<TasteResponse> = result
}

private val learned = TasteResponse(
    guide = StyleGuideDto(listOf("#111111", "#f5f0e8"), listOf("Inter"), "Calm, lots of room."),
    picks = 2,
    likes = listOf(TraitDto("airy", 1.5)),
    dislikes = listOf(TraitDto("dense", -1.0)),
)

@OptIn(ExperimentalCoroutinesApi::class)
class TasteViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })

    @Test
    fun whatSheHasLearnedIsShown() = runTest {
        val vm = TasteViewModel(FakeTaste(ApiResult.Ok(learned)), sessions())
        vm.load()
        assertEquals(TasteUi.Ready(learned), vm.ui.value)
    }

    @Test
    fun nothingToldYetAndAFailedLoadBothStayOutOfTheWay() = runTest {
        val empty = TasteViewModel(FakeTaste(ApiResult.Ok(TasteResponse())), sessions())
        empty.load()
        assertEquals(TasteUi.Hidden, empty.ui.value)
        val down = TasteViewModel(FakeTaste(ApiResult.Failed(FailureKind.Server, "not available")), sessions())
        down.load()
        assertEquals(TasteUi.Hidden, down.ui.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class TasteSectionTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theGuideAndTheLeanAreSaidInWordsAndHowToChangeThemToo() {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { TasteSection(TasteUi.Ready(learned)) }
            }
        }
        compose.onNodeWithText("HER SENSE OF YOUR TASTE").assertIsDisplayed()
        compose.onNodeWithText("Colours: #111111, #f5f0e8").assertIsDisplayed()
        compose.onNodeWithText("Typefaces: Inter").assertIsDisplayed()
        compose.onNodeWithText("From 2 choices you made:").assertIsDisplayed()
        compose.onNodeWithText("You lean towards airy.").assertIsDisplayed()
        compose.onNodeWithText("You tend to pass on dense.").assertIsDisplayed()
        compose.onNodeWithText("To change this, tell her what you like or dislike.").assertIsDisplayed()
    }

    @Test
    fun hiddenShowsNothing() {
        compose.setContent { SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { TasteSection(TasteUi.Hidden) } }
        compose.onNodeWithText("HER SENSE OF YOUR TASTE").assertDoesNotExist()
    }
}
