package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.ModelUsageGateway
import ng.spectra.app.data.ModelUsageResponse
import ng.spectra.app.data.SessionManager

sealed interface ModelUsageUi {
    /** Not loaded yet, or the server cannot say. */
    data object Hidden : ModelUsageUi
    data class Ready(val usage: ModelUsageResponse) : ModelUsageUi
}

/** Tokens and spend per model, read only. A window of 7 or 30 days. */
class ModelUsageViewModel(
    private val gateway: ModelUsageGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<ModelUsageUi>(ModelUsageUi.Hidden)
    val ui: StateFlow<ModelUsageUi> = mutable.asStateFlow()

    fun load(days: Int = 30) {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.modelUsage(session, days)) {
                is ApiResult.Ok -> mutable.value = ModelUsageUi.Ready(result.value)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    if (mutable.value !is ModelUsageUi.Ready) mutable.value = ModelUsageUi.Hidden
                }
            }
        }
    }
}
