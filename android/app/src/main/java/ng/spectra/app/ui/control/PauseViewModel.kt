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
import ng.spectra.app.data.SessionManager

data class PauseUi(
    /** False until the server has said, so the switch is not shown with a guess. */
    val loaded: Boolean = false,
    val paused: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/** The one switch on Home that stops everything she would start on her own, and brings it back. */
class PauseViewModel(
    private val gateway: ControlGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow(PauseUi())
    val ui: StateFlow<PauseUi> = mutable.asStateFlow()

    fun load() {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.pause(session)) {
                is ApiResult.Ok -> mutable.value = mutable.value.copy(loaded = true, paused = result.value.paused, error = null)
                is ApiResult.Failed -> fail(result)
            }
        }
    }

    fun set(paused: Boolean) {
        val current = mutable.value
        if (current.busy || current.paused == paused) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.setPaused(session, paused)) {
                is ApiResult.Ok -> mutable.value = mutable.value.copy(loaded = true, paused = result.value.paused, busy = false)
                is ApiResult.Failed -> fail(result)
            }
        }
    }

    private fun fail(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        mutable.value = mutable.value.copy(busy = false, error = result.message)
    }

    fun dismissError() {
        mutable.value = mutable.value.copy(error = null)
    }
}
