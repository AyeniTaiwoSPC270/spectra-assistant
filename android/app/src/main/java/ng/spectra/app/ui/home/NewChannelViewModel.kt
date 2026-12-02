package ng.spectra.app.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraGateway

class NewChannelViewModel(
    private val gateway: SpectraGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    data class State(
        val open: Boolean = false,
        val name: String = "",
        val teammates: List<String> = emptyList(),
        val chosen: String? = null,
        val busy: Boolean = false,
        val error: String? = null,
    )

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun open() {
        mutable.value = State(open = true)
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            val result = gateway.teammates(session)
            // Without a list he can still make a channel with no teammate.
            if (result is ApiResult.Ok) mutable.update { it.copy(teammates = result.value.map { agent -> agent.name }) }
        }
    }

    fun dismiss() = mutable.update { it.copy(open = false) }

    fun onName(text: String) = mutable.update { it.copy(name = text, error = null) }

    fun choose(teammate: String?) = mutable.update { it.copy(chosen = teammate) }

    fun create() {
        val current = mutable.value
        if (current.busy) return
        val name = current.name.trim().removePrefix("#").lowercase()
        if (name.length < 2) return fail("Give the channel a name, at least two letters.")
        val session = sessions.session.value ?: return
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = gateway.createChannel(session, name, current.chosen)) {
                is ApiResult.Ok -> mutable.update { it.copy(open = false, busy = false) }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    fail(result.message)
                }
            }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
