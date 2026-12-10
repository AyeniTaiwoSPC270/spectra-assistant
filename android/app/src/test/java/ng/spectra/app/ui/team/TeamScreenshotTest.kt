package ng.spectra.app.ui.team

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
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
class TeamScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val groups = listOf("web", "files", "email", "calendar", "browser", "git")
    private val members = listOf(
        Member("analyst", "Compares supplier prices and says which one to pick.", listOf("web", "files"), 3, 1, "Found three suppliers under budget"),
        Member("scout", "Looks into things on the web and brings back the short version.", listOf("web"), 0, 3, null),
        Member("writer", "Drafts documents and tidies prose.", listOf("files"), 2, 4, "Tidied the quarterly note"),
    )

    private fun show(dark: Boolean, ui: TeamUi, actions: TeamActions = TeamActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { TeamScreen(ui, actions) }
            }
        }
    }

    private fun ready(editor: Editor? = null, confirmDrop: String? = null, error: String? = null) =
        TeamUi.Ready(members, 8, groups, editor, confirmDrop, false, error)

    @Test
    fun threeTeammatesLight() {
        show(false, ready())
        compose.onRoot().captureRoboImage("build/shots/team-light.png")
    }

    @Test
    fun aBusyTeammateSaysWhatItIsOnAndAnIdleOneSaysNothing() {
        val busy = members.mapIndexed { index, member -> if (index == 0) member.copy(workingOn = "Find suppliers") else member }
        show(false, TeamUi.Ready(busy, 8, groups))
        compose.onNodeWithText("Working on: Find suppliers").assertIsDisplayed()
        compose.onNodeWithText("Working now").assertDoesNotExist()
    }

    @Test
    fun threeTeammatesDark() {
        show(true, ready())
        compose.onRoot().captureRoboImage("build/shots/team-dark.png")
    }

    @Test
    fun noTeammatesYet() {
        show(false, TeamUi.Ready(emptyList(), 8, groups))
        compose.onRoot().captureRoboImage("build/shots/team-empty.png")
    }

    @Test
    fun aNewTeammateBeingMade() {
        show(false, ready(Editor(null, "researcher", "Digs into a topic and reports what it found.", setOf("web", "files"), 1, 2)))
        compose.onRoot().captureRoboImage("build/shots/team-editor-new.png")
    }

    @Test
    fun anExistingTeammateWithTheLetGoQuestion() {
        show(true, ready(Editor("analyst", "analyst", "Compares supplier prices and says which one to pick.", setOf("web"), 3, 1), confirmDrop = "analyst"))
        compose.onRoot().captureRoboImage("build/shots/team-editor-dropping-dark.png")
    }

    @Test
    fun theEditorShowsTheServersWords() {
        show(false, ready(Editor(null, "scout", "Looks into things.", setOf("web"), 0, 0), error = "The team is full at 8. Let one go first."))
        compose.onRoot().captureRoboImage("build/shots/team-editor-error.png")
    }

    @Test
    fun theControlsCallBack() {
        val seen = mutableListOf<String>()
        show(
            false,
            ready(Editor(null, "", "", setOf("web"), 0, 0)),
            TeamActions(
                onSave = { seen += "save" },
                onDismiss = { seen += "dismiss" },
                onTool = { seen += "tool:$it" },
                onShape = { seen += "shape:$it" },
                onHue = { seen += "hue:$it" },
            ),
        )
        compose.onNodeWithText("files").performClick()
        compose.onNodeWithText("Save").performClick()
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("tool:files", "save", "dismiss"), seen)
    }

    @Test
    fun pickingALookTellsTheViewModelBothHalves() {
        val seen = mutableListOf<String>()
        show(false, ready(Editor(null, "scout", "Looks into things.", setOf("web"), 0, 0)), TeamActions(onShape = { seen += "shape:$it" }, onHue = { seen += "hue:$it" }))
        compose.onNodeWithContentDescription("Shape 3, colour 5").performClick()
        assertEquals(listOf("shape:2", "hue:4"), seen)
    }
}
