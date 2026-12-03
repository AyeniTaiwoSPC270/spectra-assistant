package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.BriefDto
import ng.spectra.app.data.BriefGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager

sealed interface BriefUi {
    data object Loading : BriefUi
    data class Unreachable(val message: String) : BriefUi
    data class Ready(val brief: BriefDto, val busy: Boolean = false, val error: String? = null) : BriefUi
}

/**
 * The morning brief as it would read now. He can mute a sender, an event or a task from it, and
 * bring any of them back; nothing here sends anything.
 */
class BriefViewModel(
    private val gateway: BriefGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<BriefUi>(BriefUi.Loading)
    val ui: StateFlow<BriefUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is BriefUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = BriefUi.Loading
        viewModelScope.launch {
            when (val result = gateway.brief(session)) {
                is ApiResult.Ok -> mutable.value = BriefUi.Ready(result.value)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    val current = mutable.value
                    mutable.value = if (current is BriefUi.Ready) current.copy(busy = false, error = result.message) else BriefUi.Unreachable(result.message)
                }
            }
        }
    }

    fun mute(key: String) = change(key, mute = true)

    fun unmute(key: String) = change(key, mute = false)

    private fun change(key: String, mute: Boolean) {
        val ready = mutable.value as? BriefUi.Ready ?: return
        if (ready.busy) return
        val session = sessions.session.value ?: return
        mutable.value = ready.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.setMuted(session, key, mute)) {
                // The list of what is shown changes with it, so read the brief again.
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    mutable.value = ready.copy(busy = false, error = result.message)
                }
            }
        }
    }
}
