package ng.spectra.app.ui.team

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.LookDto
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.TeamGateway
import ng.spectra.app.data.TeamResponse
import ng.spectra.app.data.TeammateWrite

data class Member(
    val name: String,
    val role: String,
    val tools: List<String>,
    val shape: Int,
    val hue: Int,
    val lastJob: String?,
    /** The job it is on right now (blank when the title is unknown), or null when idle. */
    val workingOn: String? = null,
)

/** The editor for one teammate. `editing == null` means a new one. */
data class Editor(
    val editing: String?,
    val name: String,
    val role: String,
    val tools: Set<String>,
    val shape: Int,
    val hue: Int,
)

sealed interface TeamUi {
    data object Loading : TeamUi
    data class Unreachable(val message: String) : TeamUi
    data class Ready(
        val members: List<Member>,
        val limit: Int,
        val groups: List<String>,
        val editor: Editor? = null,
        val confirmDrop: String? = null,
        val busy: Boolean = false,
        val error: String? = null,
    ) : TeamUi
}

private val Name = Regex("^[a-z][a-z0-9_-]{1,23}$")
private const val Looks = 5

class TeamViewModel(
    private val gateway: TeamGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<TeamUi>(TeamUi.Loading)
    val ui: StateFlow<TeamUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is TeamUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = TeamUi.Loading
        viewModelScope.launch {
            when (val result = gateway.team(session)) {
                is ApiResult.Ok -> mutable.update { current -> ready(result.value, current as? TeamUi.Ready) }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    mutable.update { current ->
                        if (current is TeamUi.Ready) current.copy(error = result.message) else TeamUi.Unreachable(result.message)
                    }
                }
            }
        }
    }

    private fun ready(team: TeamResponse, previous: TeamUi.Ready?) = TeamUi.Ready(
        members = team.items.map { Member(it.name, it.role, it.tools, it.look.shape, it.look.hue, it.lastJob, it.working?.title) },
        limit = team.limit,
        groups = team.groups,
        editor = previous?.editor,
        confirmDrop = previous?.confirmDrop,
    )

    private fun readyOrNull() = mutable.value as? TeamUi.Ready

    private inline fun editReady(change: (TeamUi.Ready) -> TeamUi.Ready) {
        val current = readyOrNull() ?: return
        mutable.value = change(current)
    }

    private inline fun editEditor(change: (Editor) -> Editor) = editReady { ready ->
        val editor = ready.editor ?: return@editReady ready
        ready.copy(editor = change(editor), error = null)
    }

    fun openCreate() = editReady { ready ->
        // A new teammate starts with a look nobody on the team has, when there is one.
        val taken = ready.members.map { it.shape to it.hue }.toSet()
        val free = (0 until Looks).flatMap { shape -> (0 until Looks).map { hue -> shape to hue } }.firstOrNull { it !in taken } ?: (0 to 0)
        ready.copy(editor = Editor(null, "", "", setOf("web"), free.first, free.second), error = null, confirmDrop = null)
    }

    fun openEdit(name: String) = editReady { ready ->
        val member = ready.members.firstOrNull { it.name == name } ?: return@editReady ready
        ready.copy(
            editor = Editor(member.name, member.name, member.role, member.tools.toSet(), member.shape, member.hue),
            error = null,
            confirmDrop = null,
        )
    }

    fun onName(text: String) = editEditor { it.copy(name = text) }

    fun onRole(text: String) = editEditor { it.copy(role = text) }

    fun pickShape(shape: Int) = editEditor { it.copy(shape = shape) }

    fun pickHue(hue: Int) = editEditor { it.copy(hue = hue) }

    /** A teammate always has at least one kind of tool, so the last one cannot be switched off. */
    fun toggleTool(group: String) = editEditor { editor ->
        val next = if (group in editor.tools) editor.tools - group else editor.tools + group
        if (next.isEmpty()) editor else editor.copy(tools = next)
    }

    fun dismissEditor() = editReady { it.copy(editor = null, error = null, confirmDrop = null) }

    fun save() {
        val ready = readyOrNull() ?: return
        val editor = ready.editor ?: return
        if (ready.busy) return
        val name = editor.name.trim().lowercase()
        val role = editor.role.trim()
        if (editor.editing == null && !Name.matches(name)) return fail("Use a short lowercase name, like researcher.")
        if (role.length < 8) return fail("Say what they are for in a sentence or two.")
        val session = sessions.session.value ?: return
        val tools = ready.groups.filter { it in editor.tools }.ifEmpty { editor.tools.toList() }
        val look = LookDto(editor.shape, editor.hue)
        mutable.value = ready.copy(busy = true, error = null)
        viewModelScope.launch {
            val original = ready.members.firstOrNull { it.name == editor.editing }
            val result = if (editor.editing == null) {
                gateway.createTeammate(session, TeammateWrite(name = name, role = role, tools = tools, look = look))
            } else {
                // Only what changed is sent, and a name is never changed.
                val write = TeammateWrite(
                    role = role.takeIf { it != original?.role },
                    tools = tools.takeIf { it != original?.tools },
                    look = look.takeIf { original == null || it != LookDto(original.shape, original.hue) },
                )
                if (write == TeammateWrite()) ApiResult.Ok(Unit) else gateway.updateTeammate(session, editor.editing, write)
            }
            finish(result)
        }
    }

    private fun finish(result: ApiResult<Unit>) {
        when (result) {
            is ApiResult.Ok -> {
                editReady { it.copy(editor = null, confirmDrop = null, busy = false, error = null) }
                fetch(showLoading = false)
            }
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) sessions.clear()
                editReady { it.copy(busy = false, error = result.message) }
            }
        }
    }

    private fun fail(message: String) = editReady { it.copy(error = message) }

    fun askDrop(name: String) = editReady { it.copy(confirmDrop = name, error = null) }

    fun cancelDrop() = editReady { it.copy(confirmDrop = null) }

    fun confirmDrop() {
        val ready = readyOrNull() ?: return
        val name = ready.confirmDrop ?: return
        if (ready.busy) return
        val session = sessions.session.value ?: return
        mutable.value = ready.copy(busy = true, error = null)
        viewModelScope.launch { finish(gateway.dropTeammate(session, name)) }
    }
}
