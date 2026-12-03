package ng.spectra.app.ui.feed

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FeedGateway
import ng.spectra.app.data.FeedItemDto
import ng.spectra.app.data.SessionManager

sealed interface FeedUi {
    data object Loading : FeedUi
    data class Unreachable(val message: String) : FeedUi
    data class Ready(
        val enabled: Boolean,
        val items: List<FeedItemDto>,
        val refreshesLeft: Int,
        val busy: Boolean = false,
        val error: String? = null,
        val notice: String? = null,
        /** The task "Do it" just started, so the screen can open its plan. Consumed once. */
        val startedRun: Long? = null,
    ) : FeedUi
}

/**
 * A few things she could help with. They are off until he switches them on, they only ever suggest, and
 * Do it starts a task whose plan he reviews first. Turning an idea down teaches her to stop suggesting it.
 */
class FeedViewModel(
    private val gateway: FeedGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<FeedUi>(FeedUi.Loading)
    val ui: StateFlow<FeedUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is FeedUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean, notice: String? = null) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = FeedUi.Loading
        viewModelScope.launch {
            when (val result = gateway.feed(session)) {
                is ApiResult.Ok -> {
                    val keep = ready()
                    mutable.value = FeedUi.Ready(result.value.enabled, result.value.items, result.value.refreshesLeft, notice = notice, startedRun = keep?.startedRun)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is FeedUi.Ready) current.copy(busy = false, error = result.message) else FeedUi.Unreachable(result.message)
    }

    private fun ready(): FeedUi.Ready? = mutable.value as? FeedUi.Ready

    /** Up keeps the idea on the list as liked; down takes it off and teaches her not to suggest it again. */
    fun vote(id: Long, up: Boolean) {
        val current = ready() ?: return
        if (current.busy || current.items.none { it.id == id }) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.vote(session, id, up)) {
                is ApiResult.Ok -> ready()?.let { now ->
                    mutable.value = now.copy(
                        busy = false,
                        items = if (up) now.items.map { if (it.id == id) it.copy(status = "liked") else it } else now.items.filterNot { it.id == id },
                    )
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismiss(id: Long) {
        val current = ready() ?: return
        if (current.busy || current.items.none { it.id == id }) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.dismiss(session, id)) {
                is ApiResult.Ok -> ready()?.let { now -> mutable.value = now.copy(busy = false, items = now.items.filterNot { it.id == id }) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    /** Starts the idea as a task held for his go-ahead; the screen then opens that task. */
    fun start(id: Long) {
        val current = ready() ?: return
        if (current.busy || current.items.none { it.id == id }) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.startIdea(session, id)) {
                is ApiResult.Ok -> ready()?.let { now -> mutable.value = now.copy(busy = false, items = now.items.filterNot { it.id == id }, startedRun = result.value) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun consumeStarted() {
        val current = ready() ?: return
        mutable.value = current.copy(startedRun = null)
    }

    fun refresh() {
        val current = ready() ?: return
        if (current.busy || current.refreshesLeft <= 0 || !current.enabled) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.refresh(session)) {
                is ApiResult.Ok -> fetch(
                    showLoading = false,
                    notice = if (result.value == 0) "Nothing new for now." else if (result.value == 1) "One new idea." else "${result.value} new ideas.",
                )
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun setEnabled(on: Boolean) {
        val current = ready() ?: return
        if (current.busy || current.enabled == on) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val result = gateway.setEnabled(session, on)) {
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismissMessage() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null, notice = null)
    }
}
