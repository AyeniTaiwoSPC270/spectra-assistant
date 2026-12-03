package ng.spectra.app.ui.control

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ActivityDto
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ControlGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager

sealed interface ActivityUi {
    data object Loading : ActivityUi
    data class Unreachable(val message: String) : ActivityUi
    data class Ready(val items: List<ActivityDto>, val hasMore: Boolean, val busy: Boolean = false, val error: String? = null) : ActivityUi
}

/** What she asked to do, what he decided, what changed: plain sentences, newest first. Nothing in it can be acted on. */
class ActivityViewModel(
    private val gateway: ControlGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<ActivityUi>(ActivityUi.Loading)
    val ui: StateFlow<ActivityUi> = mutable.asStateFlow()

    fun load() {
        val session = sessions.session.value ?: return
        if (mutable.value !is ActivityUi.Ready) mutable.value = ActivityUi.Loading
        viewModelScope.launch {
            when (val result = gateway.activity(session, null)) {
                is ApiResult.Ok -> mutable.value = ActivityUi.Ready(result.value.items, result.value.hasMore)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun loadMore() {
        val current = mutable.value as? ActivityUi.Ready ?: return
        if (!current.hasMore || current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.activity(session, current.items.lastOrNull()?.id)) {
                is ApiResult.Ok -> {
                    val now = mutable.value as? ActivityUi.Ready ?: return@launch
                    mutable.value = ActivityUi.Ready(now.items + result.value.items, result.value.hasMore)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is ActivityUi.Ready) current.copy(busy = false, error = result.message) else ActivityUi.Unreachable(result.message)
    }
}
