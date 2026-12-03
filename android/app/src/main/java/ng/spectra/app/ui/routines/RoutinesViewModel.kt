package ng.spectra.app.ui.routines

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.RoutineDto
import ng.spectra.app.data.RoutinesGateway
import ng.spectra.app.data.SessionManager

sealed interface RoutinesUi {
    data object Loading : RoutinesUi
    data class Unreachable(val message: String) : RoutinesUi
    data class Ready(
        val items: List<RoutineDto>,
        val busy: Boolean = false,
        val error: String? = null,
        val confirmDelete: RoutineDto? = null,
        /** The task a "Run now" just started, so the screen can open it. Consumed once. */
        val ranRun: Long? = null,
        /** Routines whose steps are showing. */
        val expanded: Set<Long> = emptySet(),
    ) : RoutinesUi
}

/**
 * Her saved methods. A new one waits for his yes before it can run; he can pause one, run one now and
 * delete one. Everything goes through the server's own rules, so nothing here can switch on a routine
 * that he has not approved.
 */
class RoutinesViewModel(
    private val gateway: RoutinesGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<RoutinesUi>(RoutinesUi.Loading)
    val ui: StateFlow<RoutinesUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is RoutinesUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean, keep: RoutinesUi.Ready? = null) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = RoutinesUi.Loading
        viewModelScope.launch {
            when (val result = gateway.routines(session)) {
                is ApiResult.Ok -> mutable.value = RoutinesUi.Ready(
                    result.value.items,
                    ranRun = keep?.ranRun,
                    expanded = (keep?.expanded ?: emptySet()).intersect(result.value.items.map { it.id }.toSet()),
                )
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is RoutinesUi.Ready) current.copy(busy = false, error = result.message) else RoutinesUi.Unreachable(result.message)
    }

    private fun ready(): RoutinesUi.Ready? = mutable.value as? RoutinesUi.Ready

    fun approve(id: Long) = act(id, "approve")
    fun reject(id: Long) = act(id, "reject")
    fun enable(id: Long) = act(id, "enable")
    fun disable(id: Long) = act(id, "disable")

    private fun act(id: Long, action: String) {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.routineAction(session, id, action)) {
                is ApiResult.Ok -> fetch(showLoading = false, keep = ready())
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun run(id: Long) {
        val current = ready() ?: return
        if (current.busy || current.items.firstOrNull { it.id == id }?.status != "active") return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.runRoutine(session, id)) {
                is ApiResult.Ok -> {
                    val now = ready()?.copy(busy = false, ranRun = result.value) ?: return@launch
                    mutable.value = now
                    fetch(showLoading = false, keep = now)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun consumeRan() {
        val current = ready() ?: return
        mutable.value = current.copy(ranRun = null)
    }

    fun toggleSteps(id: Long) {
        val current = ready() ?: return
        mutable.value = current.copy(expanded = if (id in current.expanded) current.expanded - id else current.expanded + id)
    }

    fun askDelete(item: RoutineDto) {
        val current = ready() ?: return
        if (!current.busy) mutable.value = current.copy(confirmDelete = item, error = null)
    }

    fun cancelDelete() {
        val current = ready() ?: return
        mutable.value = current.copy(confirmDelete = null)
    }

    fun confirmDelete() {
        val current = ready() ?: return
        val item = current.confirmDelete ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.deleteRoutine(session, item.id)) {
                is ApiResult.Ok -> fetch(showLoading = false, keep = ready()?.copy(confirmDelete = null))
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismissError() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null)
    }
}
