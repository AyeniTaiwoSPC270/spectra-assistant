package ng.spectra.app.ui.pair

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.Address
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ServerAddress
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.ui.Lines

class PairViewModel(
    private val gateway: SpectraGateway,
    private val sessions: SessionManager,
    private val deviceName: String,
) : ViewModel() {
    data class State(val address: String = "", val code: String = "", val busy: Boolean = false, val error: String? = null)

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun onAddress(text: String) = mutable.update { it.copy(address = text, error = null) }

    fun onCode(text: String) = mutable.update { it.copy(code = text, error = null) }

    fun submit() {
        val current = mutable.value
        if (current.busy) return
        val base = when (val parsed = ServerAddress.parse(current.address)) {
            is Address.Ok -> parsed.baseUrl
            is Address.Rejected -> return fail(parsed.reason)
        }
        val clean = current.code.filter { it.isLetterOrDigit() }.uppercase()
        if (clean.length != 8) return fail("The code is eight characters, like ABCD-EFGH.")
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = gateway.pair(base, "${clean.take(4)}-${clean.drop(4)}", deviceName)) {
                is ApiResult.Ok -> {
                    sessions.set(Session(base, result.value.token, result.value.name))
                    mutable.update { it.copy(busy = false) }
                }
                is ApiResult.Failed -> fail(Lines.pairError(result))
            }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
