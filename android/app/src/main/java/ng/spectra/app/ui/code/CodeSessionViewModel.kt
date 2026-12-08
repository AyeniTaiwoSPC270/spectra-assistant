package ng.spectra.app.ui.code

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.CodeDiffDto
import ng.spectra.app.data.CodeGateway
import ng.spectra.app.data.CodeSessionDetail
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager

sealed interface CodeSessionUi {
    data object Loading : CodeSessionUi
    data class Unreachable(val message: String) : CodeSessionUi
    data class Ready(
        val detail: CodeSessionDetail,
        val diff: CodeDiffDto? = null,
        val diffOpen: Boolean = false,
        val busy: Boolean = false,
        val error: String? = null,
    ) : CodeSessionUi {
        val running: Boolean get() = detail.status == "active"
    }
}

const val CODE_POLL_MS = 3_000L

/**
 * One session, watched. It reads the session every few seconds while the screen is visible, and
 * stops the moment the screen is left or the session ends. A dropped connection is just a failed
 * read, so there is no stream to reconnect and nothing to miss: the server keeps every event.
 */
class CodeSessionViewModel(
    private val id: Long,
    private val gateway: CodeGateway,
    private val sessions: SessionManager,
    private val pollMs: Long = CODE_POLL_MS,
) : ViewModel() {
    private val mutable = MutableStateFlow<CodeSessionUi>(CodeSessionUi.Loading)
    val ui: StateFlow<CodeSessionUi> = mutable.asStateFlow()
    private var watching: Job? = null

    fun load() = fetch(showLoading = mutable.value !is CodeSessionUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        if (showLoading) mutable.value = CodeSessionUi.Loading
        viewModelScope.launch { refresh() }
    }

    private suspend fun refresh() {
        val session = sessions.session.value ?: return
        when (val result = gateway.codeSession(session, id)) {
            is ApiResult.Ok -> {
                val keep = ready()
                mutable.value = (keep ?: CodeSessionUi.Ready(result.value)).copy(detail = result.value, busy = false)
            }
            is ApiResult.Failed -> failed(result)
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is CodeSessionUi.Ready) current.copy(busy = false, error = result.message) else CodeSessionUi.Unreachable(result.message)
    }

    private fun ready(): CodeSessionUi.Ready? = mutable.value as? CodeSessionUi.Ready

    fun startWatching() {
        if (watching?.isActive == true) return
        watching = viewModelScope.launch {
            while (isActive) {
                refresh()
                // A finished session needs no more looking; the read above has already shown how it ended.
                if (ready()?.running == false) break
                delay(pollMs)
            }
        }
    }

    fun stopWatching() {
        watching?.cancel()
        watching = null
    }

    fun stop() = act { session -> gateway.stopCode(session, id) }

    /** Cycles to the next mode a phone offers. It applies from the next turn, and the server refuses it mid-turn. */
    fun cycleMode() {
        val current = ready()?.detail?.mode ?: return
        val next = CodeModes[(CodeModes.indexOf(current) + 1) % CodeModes.size]
        act { session -> gateway.setCodeMode(session, id, next) }
    }

    fun decide(approvalId: Long, allow: Boolean) = act { session -> gateway.decideCode(session, approvalId, allow) }

    private fun act(call: suspend (Session) -> ApiResult<Unit>) {
        val state = ready() ?: return
        if (state.busy) return
        val session = sessions.session.value ?: return
        mutable.value = state.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = call(session)) {
                is ApiResult.Ok -> refresh()
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun openDiff() {
        val state = ready() ?: return
        val session = sessions.session.value ?: return
        mutable.value = state.copy(diffOpen = true, busy = true)
        viewModelScope.launch {
            when (val result = gateway.codeDiff(session, id)) {
                is ApiResult.Ok -> ready()?.let { mutable.value = it.copy(diff = result.value, busy = false) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun closeDiff() {
        ready()?.let { mutable.value = it.copy(diffOpen = false) }
    }

    fun dismissError() {
        ready()?.let { mutable.value = it.copy(error = null) }
    }
}
