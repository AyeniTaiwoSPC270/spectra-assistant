package ng.spectra.app.ui.control

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ControlGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.ResetCounts
import ng.spectra.app.data.RuleDto
import ng.spectra.app.data.SessionManager

/** A reset he has asked for and is looking at the numbers of; nothing is removed until he confirms. */
sealed interface ResetFlow {
    data class Confirm(val level: String, val counts: ResetCounts) : ResetFlow
}

sealed interface ControlUi {
    data object Loading : ControlUi
    data class Unreachable(val message: String) : ControlUi
    data class Ready(
        val rules: List<RuleDto>,
        val scope: String,
        val busy: Boolean = false,
        val error: String? = null,
        val reset: ResetFlow? = null,
        /** What just happened, in a sentence, such as a reset that finished. */
        val notice: String? = null,
    ) : ControlUi
}

object ResetLevel {
    const val Memory = "memory"
    const val Everything = "everything"
}

/**
 * What she may do without asking, per kind of action, and the two ways to start over. A row he cannot
 * loosen is refused here without asking the server; a reset always shows what will go first.
 */
class ControlViewModel(
    private val gateway: ControlGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<ControlUi>(ControlUi.Loading)
    val ui: StateFlow<ControlUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is ControlUi.Ready, notice = null)

    fun retry() = fetch(showLoading = true, notice = null)

    private fun fetch(showLoading: Boolean, notice: String?) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = ControlUi.Loading
        viewModelScope.launch {
            when (val result = gateway.rules(session)) {
                is ApiResult.Ok -> mutable.value = ControlUi.Ready(result.value.classes, result.value.scope, notice = notice)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is ControlUi.Ready) current.copy(busy = false, error = result.message) else ControlUi.Unreachable(result.message)
    }

    private fun ready(): ControlUi.Ready? = mutable.value as? ControlUi.Ready

    fun setMode(id: String, mode: String) {
        val current = ready() ?: return
        val row = current.rules.firstOrNull { it.id == id } ?: return
        if (current.busy || row.mode == mode || row.fixed) return
        if (mode == "free" && !row.canFree) {
            mutable.value = current.copy(error = "That one can never be made looser. It stays as it is.")
            return
        }
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.setRule(session, id, mode)) {
                is ApiResult.Ok -> {
                    val now = ready() ?: return@launch
                    mutable.value = now.copy(busy = false, rules = now.rules.map { if (it.id == id) it.copy(mode = mode) else it })
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    /** Looks at what a reset would remove and shows it; removes nothing. */
    fun askReset(level: String) {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.resetPreview(session, level)) {
                is ApiResult.Ok -> ready()?.let { mutable.value = it.copy(busy = false, reset = ResetFlow.Confirm(level, result.value.counts)) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun cancelReset() {
        val current = ready() ?: return
        if (!current.busy) mutable.value = current.copy(reset = null)
    }

    fun confirmReset() {
        val current = ready() ?: return
        val confirm = current.reset as? ResetFlow.Confirm ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.reset(session, confirm.level)) {
                is ApiResult.Ok -> {
                    val sentence = if (confirm.level == ResetLevel.Everything) "Done. She has forgotten what she learned and set up." else "Done. She has forgotten what she learned."
                    // The rules may have changed with it, so read them again.
                    fetch(showLoading = false, notice = sentence)
                }
                // The confirmation stays, so he can try again or keep everything.
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismissMessage() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null, notice = null)
    }
}
