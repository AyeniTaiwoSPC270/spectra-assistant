package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.PrimaryChannelGateway
import ng.spectra.app.data.PrimaryOptionDto
import ng.spectra.app.data.SessionManager

sealed interface PrimaryUi {
    /** The server cannot say right now (an older server, or it is down): the section stays out of the way. */
    data object Hidden : PrimaryUi
    data class Ready(val primary: String, val options: List<PrimaryOptionDto>, val error: String? = null) : PrimaryUi
}

/** Where she starts things. A channel that is down is refused by the server, and the pin stays where it was. */
class PrimaryChannelViewModel(
    private val gateway: PrimaryChannelGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<PrimaryUi>(PrimaryUi.Hidden)
    val ui: StateFlow<PrimaryUi> = mutable.asStateFlow()

    fun load() {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.primaryChannel(session)) {
                is ApiResult.Ok -> mutable.value = PrimaryUi.Ready(result.value.primary, result.value.options)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    if (mutable.value !is PrimaryUi.Ready) mutable.value = PrimaryUi.Hidden
                }
            }
        }
    }

    fun choose(channel: String) {
        val current = mutable.value as? PrimaryUi.Ready ?: return
        if (channel == current.primary) return
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.setPrimaryChannel(session, channel)) {
                is ApiResult.Ok -> mutable.value = current.copy(primary = channel, error = null)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    mutable.value = current.copy(error = result.message)
                }
            }
        }
    }

    fun dismiss() {
        (mutable.value as? PrimaryUi.Ready)?.let { mutable.value = it.copy(error = null) }
    }
}
