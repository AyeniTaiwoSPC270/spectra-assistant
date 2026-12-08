package ng.spectra.app.ui.code

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.CodeGateway
import ng.spectra.app.data.CodeSessionDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.RepoDto
import ng.spectra.app.data.SessionManager

/** The modes a phone offers. bypassPermissions is not one of them: it needs a marker in the repository. */
val CodeModes = listOf("manual", "acceptEdits", "plan", "auto")

/** The sheet for a new session: which repo, what to do, and in which mode. */
data class NewCode(val repo: String, val goal: String = "", val mode: String = "manual")

sealed interface CodeListUi {
    data object Loading : CodeListUi
    data class Unreachable(val message: String) : CodeListUi

    /** [off] is true when the server answered that coding is not running there. */
    data class Ready(
        val repos: List<RepoDto>,
        val sessions: List<CodeSessionDto>,
        val sheet: NewCode? = null,
        val busy: Boolean = false,
        val error: String? = null,
        /** The id of a session just started, consumed once so the screen can open it. */
        val started: Long? = null,
        val off: Boolean = false,
    ) : CodeListUi
}

const val CODE_OFF = "CODE_OFF"

/** Repos she can work in and the recent sessions, with a sheet to start a new one. */
class CodeListViewModel(
    private val gateway: CodeGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<CodeListUi>(CodeListUi.Loading)
    val ui: StateFlow<CodeListUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is CodeListUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = CodeListUi.Loading
        viewModelScope.launch {
            val repos = gateway.codeRepos(session)
            if (repos is ApiResult.Failed) {
                if (repos.code == CODE_OFF) mutable.value = CodeListUi.Ready(emptyList(), emptyList(), off = true) else failed(repos)
                return@launch
            }
            val recent = gateway.codeSessions(session)
            if (recent is ApiResult.Failed) {
                failed(recent)
                return@launch
            }
            val keep = ready()
            mutable.value = (keep ?: CodeListUi.Ready(emptyList(), emptyList()))
                .copy(repos = (repos as ApiResult.Ok).value, sessions = (recent as ApiResult.Ok).value, busy = false, off = false)
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is CodeListUi.Ready) current.copy(busy = false, error = result.message) else CodeListUi.Unreachable(result.message)
    }

    private fun ready(): CodeListUi.Ready? = mutable.value as? CodeListUi.Ready

    fun openSheet(repo: String) {
        ready()?.let { mutable.value = it.copy(sheet = NewCode(repo), error = null) }
    }

    fun onGoal(goal: String) {
        ready()?.let { state -> state.sheet?.let { mutable.value = state.copy(sheet = it.copy(goal = goal)) } }
    }

    fun setMode(mode: String) {
        ready()?.let { state -> state.sheet?.let { mutable.value = state.copy(sheet = it.copy(mode = mode)) } }
    }

    fun dismissSheet() {
        ready()?.let { mutable.value = it.copy(sheet = null) }
    }

    fun dismissError() {
        ready()?.let { mutable.value = it.copy(error = null) }
    }

    fun start() {
        val state = ready() ?: return
        val sheet = state.sheet ?: return
        val goal = sheet.goal.trim()
        if (goal.isEmpty() || state.busy) return
        val session = sessions.session.value ?: return
        mutable.value = state.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.startCode(session, sheet.repo, goal, sheet.mode)) {
                is ApiResult.Ok -> ready()?.let { mutable.value = it.copy(busy = false, sheet = null, started = result.value.sessionId) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun consumeStarted() {
        ready()?.let { mutable.value = it.copy(started = null) }
        load()
    }
}
