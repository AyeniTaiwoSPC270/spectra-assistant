package ng.spectra.app.ui.agent

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.AgentResponse
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeAgentGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.InstructionDto
import ng.spectra.app.data.PersonaDto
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

private val response = AgentResponse(
    persona = PersonaDto("I am dry and kind.", 18, 8000),
    nickname = "Captain",
    instructions = listOf(InstructionDto(2, "Keep replies short")),
)

@OptIn(ExperimentalCoroutinesApi::class)
class AgentViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private fun gateway() = FakeAgentGateway(ApiResult.Ok(response))
    private fun ready(vm: AgentViewModel) = vm.ui.value as AgentUi.Ready

    @Test
    fun loadingShowsThePersonaTheNicknameAndTheInstructions() = runTest {
        val vm = AgentViewModel(gateway(), sessions())
        vm.load()
        assertEquals("I am dry and kind.", ready(vm).persona)
        assertEquals("I am dry and kind.", ready(vm).draft)
        assertEquals("Captain", ready(vm).nickname)
        assertEquals(listOf(InstructionDto(2, "Keep replies short")), ready(vm).instructions)
        assertFalse("nothing to save yet", ready(vm).canSave)
    }

    @Test
    fun editingEnablesSaveAndSavingSendsTheTrimmedTextAndSaysSaved() = runTest {
        val gateway = gateway()
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.onPersona("  Warm and a little cheeky.  ")
        assertTrue(ready(vm).canSave)
        vm.savePersona()
        assertEquals(listOf("Warm and a little cheeky."), gateway.personas)
        assertEquals("Warm and a little cheeky.", ready(vm).persona)
        assertTrue(ready(vm).saved)
        assertFalse(ready(vm).canSave)
        vm.onPersona("Something else")
        assertFalse("editing again clears the saved note", ready(vm).saved)
    }

    @Test
    fun anEmptyOrTooLongPersonaIsRefusedHereAndNeverSent() = runTest {
        val gateway = gateway()
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.onPersona("   ")
        vm.savePersona()
        assertEquals("Her persona cannot be empty.", ready(vm).error)
        vm.onPersona("x".repeat(8001))
        assertTrue(ready(vm).tooLong)
        assertFalse(ready(vm).canSave)
        vm.savePersona()
        assertEquals("That is 8001 characters and she can hold 8000. Shorten it first.", ready(vm).error)
        assertTrue(gateway.personas.isEmpty())
    }

    @Test
    fun aFailedSaveKeepsEverythingHeTyped() = runTest {
        val gateway = gateway().apply { writeResult = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.") }
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.onPersona("A long new persona he spent time on")
        vm.savePersona()
        assertEquals("A long new persona he spent time on", ready(vm).draft)
        assertEquals("I am dry and kind.", ready(vm).persona)
        assertEquals("Cannot reach the server.", ready(vm).error)
        assertFalse(ready(vm).busy)
    }

    @Test
    fun theUnsavedDraftSurvivesAReload() = runTest {
        val gateway = gateway()
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.onPersona("Half written")
        vm.onInstruction("Answer in one line")
        vm.addInstruction()
        assertEquals("adding an instruction reloads, and the draft stays", "Half written", ready(vm).draft)
    }

    @Test
    fun addingAnInstructionSendsItReadsAgainAndClearsTheBox() = runTest {
        val gateway = gateway()
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.onInstruction("  Answer in one line  ")
        vm.addInstruction()
        assertEquals(listOf("Answer in one line"), gateway.instructionsAdded)
        assertEquals(2, gateway.agentCalls)
        assertEquals("", ready(vm).instructionDraft)
        vm.onInstruction("   ")
        vm.addInstruction()
        assertEquals(1, gateway.instructionsAdded.size)
        vm.onInstruction("z".repeat(INSTRUCTION_MAX + 1))
        vm.addInstruction()
        assertEquals("Keep an instruction under 200 characters.", ready(vm).error)
        assertEquals(1, gateway.instructionsAdded.size)
    }

    @Test
    fun removingAnInstructionTakesItOffTheListWithoutReloading() = runTest {
        val gateway = gateway()
        val vm = AgentViewModel(gateway, sessions())
        vm.load()
        vm.dropInstruction(2)
        assertEquals(listOf(2L), gateway.instructionsDropped)
        assertTrue(ready(vm).instructions.isEmpty())
        assertEquals(1, gateway.agentCalls)
    }

    @Test
    fun theStateNeverPrintsHerPersona() = runTest {
        val vm = AgentViewModel(gateway(), sessions())
        vm.load()
        vm.onPersona("A private secret persona")
        assertFalse(vm.ui.value.toString().contains("private secret"))
        assertFalse(vm.ui.value.toString().contains("dry and kind"))
    }

    @Test
    fun aRevokedTokenSignsThePhoneOut() = runTest {
        val sessions = sessions()
        AgentViewModel(FakeAgentGateway(ApiResult.Failed(FailureKind.Unauthorized, "no")), sessions).load()
        assertNull(sessions.session.value)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AgentScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private fun ready(draft: String = "I am dry and kind.", nickname: String? = "Captain", error: String? = null, saved: Boolean = false, max: Int = 8000) =
        AgentUi.Ready("I am dry and kind.", draft, max, nickname, response.instructions, error = error, saved = saved)

    private fun show(ui: AgentUi, actions: AgentActions = AgentActions()) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { AgentScreen(ui, actions) }
            }
        }
    }

    @Test
    fun herNameIsFixedAndTheNicknameIsShownButNotEditable() {
        show(ready())
        compose.onNodeWithText("She is Spectra. The rest of her you can shape.").assertExists()
        compose.onNodeWithText("She calls you Captain. She chose it, so ask her in chat if you want it changed.").performScrollTo().assertExists()
    }

    @Test
    fun withNoNicknameItSaysSheHasNotChosenOne() {
        assertEquals("She has not picked a name for you yet.", nicknameLine(null))
        assertEquals("She has not picked a name for you yet.", nicknameLine("  "))
    }

    @Test
    fun theCounterShowsHowMuchOfTheLimitIsUsed() {
        show(ready(draft = "x".repeat(1234)))
        compose.onNodeWithText("1,234 of 8,000").performScrollTo().assertExists()
    }

    @Test
    fun saveIsOnlyOfferedForARealChange() {
        var saved = 0
        show(ready(draft = "A different persona"), AgentActions(onSavePersona = { saved += 1 }))
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals(1, saved)
    }

    @Test
    fun anUnchangedPersonaDoesNotOfferToSave() {
        var saved = 0
        show(ready(), AgentActions(onSavePersona = { saved += 1 }))
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals("a disabled button does nothing", 0, saved)
    }

    @Test
    fun aSavedPersonaSaysWhenSheWillUseIt() {
        show(ready(saved = true))
        compose.onNodeWithText("Saved. She will use it from her next message.").performScrollTo().assertExists()
    }

    @Test
    fun instructionsCanBeRemovedAndAddedAndMemoryIsOneTapAway() {
        val dropped = mutableListOf<Long>()
        var added = 0
        var memory = 0
        show(ready(), AgentActions(onDropInstruction = { dropped += it }, onAddInstruction = { added += 1 }, onOpenMemory = { memory += 1 }))
        compose.onNodeWithText("Keep replies short").performScrollTo().assertExists()
        compose.onNodeWithText("Remove").performScrollTo().performClick()
        assertEquals(listOf(2L), dropped)
        compose.onNodeWithText("Add").performScrollTo().performClick()
        assertEquals("nothing typed, so Add does nothing", 0, added)
        compose.onNodeWithText("See what she remembers").performScrollTo().performClick()
        assertEquals(1, memory)
    }

    @Test
    fun noInstructionsSaysNone() {
        show(AgentUi.Ready("p", "p", 8000, null, emptyList()))
        compose.onNodeWithText("None yet.").performScrollTo().assertExists()
        assertEquals(0, compose.onAllNodesWithText("Remove").fetchSemanticsNodes().size)
    }

    @Test
    fun noSignalOffersToTryAgain() {
        var tried = 0
        show(AgentUi.Unreachable("I can't reach the server."), AgentActions(onRetry = { tried += 1 }))
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, tried)
    }
}
