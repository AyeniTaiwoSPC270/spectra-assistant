package ng.spectra.app.share

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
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

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class ShareScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private val targets = listOf(ShareViewModel.Target("general", "#general"), ShareViewModel.Target("7", "#jobs"), ShareViewModel.Target("9", "#trip"))

    private fun shot(state: ShareViewModel.State, file: String, dark: Boolean = false) {
        show(dark) { ShareSheet(state, {}, {}, {}, {}) }
        compose.onRoot().captureRoboImage("build/shots/$file.png")
    }

    @Test
    fun aLinkAndANote() = shot(
        ShareViewModel.State(items = listOf(ShareItem.Link("https://example.com/articles/the-long-address-of-a-good-read", "A good read")), targets = targets, note = "Summarise this for me"),
        "share-link-light",
    )

    @Test
    fun twoFilesInTheDark() = shot(
        ShareViewModel.State(
            items = listOf(
                ShareItem.File(Uri.parse("content://x/1"), "receipt.jpg", "image/jpeg", 1_500_000),
                ShareItem.File(Uri.parse("content://x/2"), "tenancy agreement.pdf", "application/pdf", 90_000),
            ),
            targets = targets,
            chosen = "7",
        ),
        "share-files-dark",
        dark = true,
    )

    @Test
    fun aRefusal() = shot(
        ShareViewModel.State(items = listOf(ShareItem.Text("Meet at 9")), targets = targets, error = "That one is too big to hand over (15 MB limit)."),
        "share-error-light",
    )

    @Test
    fun theButtonsAndChipsCallBack() {
        val seen = mutableListOf<String>()
        show(false) { ShareSheet(ShareViewModel.State(items = listOf(ShareItem.Text("Meet at 9")), targets = targets), { seen += "pick $it" }, {}, { seen += "send" }, { seen += "cancel" }) }
        compose.onNodeWithText("#jobs").performClick()
        compose.onNodeWithText("Send").performClick()
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("pick 7", "send", "cancel"), seen)
    }

    @Test
    fun sendingIsDisabledWhileBusy() {
        val seen = mutableListOf<String>()
        show(false) { ShareSheet(ShareViewModel.State(items = listOf(ShareItem.Text("Meet at 9")), targets = targets, busy = true), {}, {}, { seen += "send" }, {}) }
        compose.onNodeWithText("Sending").performClick()
        assertEquals(emptyList<String>(), seen)
    }
}
