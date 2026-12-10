package ng.spectra.app.ui.team

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeTeamGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.LookDto
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.TeamResponse
import ng.spectra.app.data.TeammateFullDto
import ng.spectra.app.data.TeammateWrite
import ng.spectra.app.data.WorkingDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class TeamViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val groups = listOf("web", "files", "email")
    private val analyst = TeammateFullDto("analyst", "Compares supplier prices.", listOf("web"), LookDto(3, 1), 2, "Found three suppliers")
    private val writer = TeammateFullDto("writer", "Drafts documents and tidies prose.", listOf("web", "files"), LookDto(0, 0), 0, null)

    private fun team(vararg members: TeammateFullDto, limit: Int = 8) = ApiResult.Ok(TeamResponse(members.toList(), limit, groups))
    private fun sessions(store: InMemoryTokenStore = InMemoryTokenStore()) = SessionManager(store.also { it.save(session) })
    private fun ready(vm: TeamViewModel) = vm.ui.value as TeamUi.Ready

    @Test
    fun loadingShowsTheMembersWithTheirLooks() = runTest {
        val vm = TeamViewModel(FakeTeamGateway(team(analyst, writer)), sessions())
        assertEquals(TeamUi.Loading, vm.ui.value)
        vm.load()
        val state = ready(vm)
        assertEquals(listOf("analyst", "writer"), state.members.map { it.name })
        assertEquals(3, state.members[0].shape)
        assertEquals(1, state.members[0].hue)
        assertEquals("Found three suppliers", state.members[0].lastJob)
        assertEquals(groups, state.groups)
        assertEquals(8, state.limit)
        assertNull(state.editor)
    }

    @Test
    fun aTeammateOnAJobIsMarkedWorkingAndTheRestAreIdle() = runTest {
        val busy = analyst.copy(working = WorkingDto("Find suppliers", 1))
        val vm = TeamViewModel(FakeTeamGateway(team(busy, writer)), sessions())
        vm.load()
        assertEquals(listOf("Find suppliers", null), ready(vm).members.map { it.workingOn })
    }

    @Test
    fun aResponseFromAnOlderServerWithNoWorkingFieldStillLoads() {
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        val parsed = json.decodeFromString(TeamResponse.serializer(), """{"items":[{"name":"a","role":"does things","look":{"shape":0,"hue":0}}],"limit":8,"groups":[]}""")
        assertNull(parsed.items.single().working)
    }

    @Test
    fun aFailedLoadIsUnreachableAndRetryAsksAgain() = runTest {
        val gateway = FakeTeamGateway(ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server."))
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        assertEquals(TeamUi.Unreachable("Cannot reach the server."), vm.ui.value)
        gateway.teamResult = team(analyst)
        vm.retry()
        assertEquals(1, ready(vm).members.size)
        assertEquals(2, gateway.teamCalls)
    }

    @Test
    fun aNewTeammateStartsWithALookNobodyHas() = runTest {
        val vm = TeamViewModel(FakeTeamGateway(team(analyst, writer)), sessions())
        vm.load()
        vm.openCreate()
        val editor = ready(vm).editor!!
        assertNull(editor.editing)
        assertEquals(setOf("web"), editor.tools)
        assertTrue("look must be free", (editor.shape to editor.hue) !in listOf(3 to 1, 0 to 0))
    }

    @Test
    fun theNameAndRoleAreCheckedBeforeAnythingIsSent() = runTest {
        val gateway = FakeTeamGateway(team())
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.openCreate()
        vm.onName("Not A Name")
        vm.onRole("Compares supplier prices.")
        vm.save()
        assertEquals("Use a short lowercase name, like researcher.", ready(vm).error)
        vm.onName("analyst")
        vm.onRole("short")
        vm.save()
        assertEquals("Say what they are for in a sentence or two.", ready(vm).error)
        assertTrue(gateway.created.isEmpty())
        vm.onRole("Compares supplier prices.")
        assertNull("editing clears the message", ready(vm).error)
    }

    @Test
    fun aGoodNewTeammateIsSentWithItsLookThenTheListReloads() = runTest {
        val gateway = FakeTeamGateway(team())
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.openCreate()
        vm.onName("  Analyst ")
        vm.onRole("  Compares supplier prices.  ")
        vm.toggleTool("files")
        vm.pickShape(2)
        vm.pickHue(4)
        gateway.teamResult = team(analyst)
        vm.save()
        assertEquals(
            listOf(TeammateWrite(name = "analyst", role = "Compares supplier prices.", tools = listOf("web", "files"), look = LookDto(2, 4))),
            gateway.created,
        )
        assertNull(ready(vm).editor)
        assertEquals(listOf("analyst"), ready(vm).members.map { it.name })
    }

    @Test
    fun editingSendsOnlyWhatChangedAndNeverTheName() = runTest {
        val gateway = FakeTeamGateway(team(analyst))
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.openEdit("analyst")
        vm.pickHue(2)
        vm.save()
        assertEquals(listOf("analyst" to TeammateWrite(look = LookDto(3, 2))), gateway.updated)
        vm.openEdit("analyst")
        vm.onRole("Now looks after the quarterly numbers.")
        vm.toggleTool("email")
        vm.save()
        assertEquals(
            "analyst" to TeammateWrite(role = "Now looks after the quarterly numbers.", tools = listOf("web", "email")),
            gateway.updated.last(),
        )
    }

    @Test
    fun savingWithNothingChangedSendsNothing() = runTest {
        val gateway = FakeTeamGateway(team(analyst))
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.openEdit("analyst")
        vm.save()
        assertTrue(gateway.updated.isEmpty())
        assertNull(ready(vm).editor)
    }

    @Test
    fun theLastToolCannotBeSwitchedOff() = runTest {
        val vm = TeamViewModel(FakeTeamGateway(team(analyst)), sessions())
        vm.load()
        vm.openEdit("analyst")
        vm.toggleTool("web")
        assertEquals(setOf("web"), ready(vm).editor!!.tools)
        vm.toggleTool("files")
        vm.toggleTool("web")
        assertEquals(setOf("files"), ready(vm).editor!!.tools)
    }

    @Test
    fun aTeammateIsOnlyLetGoAfterTheAnswerIsYes() = runTest {
        val gateway = FakeTeamGateway(team(analyst, writer))
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.confirmDrop()
        assertTrue("nothing asked yet", gateway.dropped.isEmpty())
        vm.askDrop("writer")
        assertEquals("writer", ready(vm).confirmDrop)
        vm.cancelDrop()
        assertNull(ready(vm).confirmDrop)
        vm.confirmDrop()
        assertTrue(gateway.dropped.isEmpty())
        vm.askDrop("writer")
        gateway.teamResult = team(analyst)
        vm.confirmDrop()
        assertEquals(listOf("writer"), gateway.dropped)
        assertEquals(listOf("analyst"), ready(vm).members.map { it.name })
        assertNull(ready(vm).confirmDrop)
    }

    @Test
    fun aFullTeamShowsTheServersWordsAndKeepsTheEditorOpen() = runTest {
        val gateway = FakeTeamGateway(team(analyst))
        gateway.writeResult = ApiResult.Failed(FailureKind.Rejected, "The team is full at 8. Let one go first.", "TEAM_FULL")
        val vm = TeamViewModel(gateway, sessions())
        vm.load()
        vm.openCreate()
        vm.onName("scout")
        vm.onRole("Looks into things on the web.")
        vm.save()
        assertEquals("The team is full at 8. Let one go first.", ready(vm).error)
        assertEquals("scout", ready(vm).editor!!.name)
        assertEquals(false, ready(vm).busy)
    }

    @Test
    fun aRevokedTokenForgetsTheSession() = runTest {
        val store = InMemoryTokenStore()
        val sessions = sessions(store)
        val gateway = FakeTeamGateway(team(analyst))
        val vm = TeamViewModel(gateway, sessions)
        vm.load()
        vm.openCreate()
        vm.onName("scout")
        vm.onRole("Looks into things on the web.")
        gateway.writeResult = ApiResult.Failed(FailureKind.Unauthorized, "no")
        vm.save()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }
}
