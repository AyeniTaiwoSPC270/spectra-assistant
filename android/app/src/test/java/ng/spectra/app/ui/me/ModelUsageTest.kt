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
import ng.spectra.app.data.ModelUsageDto
import ng.spectra.app.data.ModelUsageGateway
import ng.spectra.app.data.ModelUsageResponse
import ng.spectra.app.data.ModelUsageTotalDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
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

private class FakeUsage(var result: ApiResult<ModelUsageResponse>) : ModelUsageGateway {
    var askedDays = 0
    override suspend fun modelUsage(session: Session, days: Int): ApiResult<ModelUsageResponse> {
        askedDays = days
        return result
    }
}

private val used = ModelUsageResponse(
    days = 30,
    items = listOf(
        ModelUsageDto("groq", "openai/gpt-oss-120b", calls = 12, failed = 1, tokensIn = 1_250_000, tokensOut = 48_000, costUsd = 0.5, spendKnown = true),
        ModelUsageDto("freemodel", "gpt-6-luna", calls = 3, tokensIn = 900, tokensOut = 120, costUsd = 0.0, spendKnown = false),
    ),
    total = ModelUsageTotalDto(calls = 15, failed = 1, tokensIn = 1_250_900, tokensOut = 48_120, costUsd = 0.5, spendKnown = false),
)

@OptIn(ExperimentalCoroutinesApi::class)
class ModelUsageViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })

    @Test
    fun usageIsShownAndTheWindowIsPassedOn() = runTest {
        val gateway = FakeUsage(ApiResult.Ok(used))
        val vm = ModelUsageViewModel(gateway, sessions())
        vm.load(7)
        assertEquals(ModelUsageUi.Ready(used), vm.ui.value)
        assertEquals(7, gateway.askedDays)
    }

    @Test
    fun aFailedLoadStaysOutOfTheWayAndKeepsWhatWasShown() = runTest {
        val gateway = FakeUsage(ApiResult.Failed(FailureKind.Server, "not available"))
        val vm = ModelUsageViewModel(gateway, sessions())
        vm.load()
        assertEquals(ModelUsageUi.Hidden, vm.ui.value)
        gateway.result = ApiResult.Ok(used)
        vm.load()
        gateway.result = ApiResult.Failed(FailureKind.Server, "not available")
        vm.load()
        assertEquals(ModelUsageUi.Ready(used), vm.ui.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ModelUsageSectionTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun eachModelShowsTokensInAndOutAndSpend() {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { ModelUsageSection(ModelUsageUi.Ready(used)) }
            }
        }
        compose.onNodeWithText("MODEL USAGE").assertIsDisplayed()
        compose.onNodeWithText("groq · openai/gpt-oss-120b").assertIsDisplayed()
        compose.onNodeWithText("1.25M in · 48.0k out · $0.5000 · 1 failed").assertIsDisplayed()
        compose.onNodeWithText("freemodel · gpt-6-luna").assertIsDisplayed()
        compose.onNodeWithText("900 in · 120 out · at least $0.0000").assertIsDisplayed()
        compose.onNodeWithText("Last 30 days: 1.25M in · 48.1k out · at least $0.5000").assertIsDisplayed()
    }

    @Test
    fun hiddenShowsNothing() {
        compose.setContent { SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { ModelUsageSection(ModelUsageUi.Hidden) } }
        compose.onNodeWithText("MODEL USAGE").assertDoesNotExist()
    }
}
