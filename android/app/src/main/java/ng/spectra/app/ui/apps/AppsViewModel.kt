package ng.spectra.app.ui.apps

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AppDto
import ng.spectra.app.data.ControlGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager

sealed interface AppsUi {
    data object Loading : AppsUi
    data class Unreachable(val message: String) : AppsUi
    data class Ready(
        val items: List<AppDto>,
        val busy: Boolean = false,
        val error: String? = null,
        /** The app whose token he is pasting, if any. */
        val tokenFor: AppDto? = null,
        /** What he has typed so far. It lives only here and is cleared the moment it is sent or cancelled. */
        val token: String = "",
        val confirmDisconnect: AppDto? = null,
    ) : AppsUi {
        // A token must never reach a log or a failure message, so it is left out of the printed form.
        override fun toString() = "Ready(items=$items, busy=$busy, error=$error, tokenFor=${tokenFor?.id}, confirmDisconnect=${confirmDisconnect?.id})"
    }
}

/** The shortest a pasted token can be and still look like one. */
const val MIN_TOKEN = 8

/**
 * The apps she can use: how far she may go in each, and where a token can be pasted for the ones that
 * take one. The secret goes to the server and is never read back.
 */
class AppsViewModel(
    private val gateway: ControlGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<AppsUi>(AppsUi.Loading)
    val ui: StateFlow<AppsUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is AppsUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = AppsUi.Loading
        viewModelScope.launch {
            when (val result = gateway.apps(session)) {
                is ApiResult.Ok -> mutable.value = AppsUi.Ready(result.value.items)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is AppsUi.Ready) current.copy(busy = false, error = result.message) else AppsUi.Unreachable(result.message)
    }

    private fun ready(): AppsUi.Ready? = mutable.value as? AppsUi.Ready

    fun setCeiling(appId: String, ceiling: String) {
        val current = ready() ?: return
        val app = current.items.firstOrNull { it.id == appId } ?: return
        if (current.busy || app.ceiling == ceiling) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.setCeiling(session, appId, ceiling)) {
                is ApiResult.Ok -> ready()?.let { now -> mutable.value = now.copy(busy = false, items = now.items.map { if (it.id == appId) it.copy(ceiling = ceiling) else it }) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun openToken(app: AppDto) {
        val current = ready() ?: return
        if (!app.tokenEntry || app.provider == null) return
        mutable.value = current.copy(tokenFor = app, token = "", error = null, confirmDisconnect = null)
    }

    fun onToken(text: String) {
        val current = ready() ?: return
        if (current.tokenFor != null) mutable.value = current.copy(token = text)
    }

    fun cancelToken() {
        val current = ready() ?: return
        mutable.value = current.copy(tokenFor = null, token = "")
    }

    fun saveToken() {
        val current = ready() ?: return
        val app = current.tokenFor ?: return
        val provider = app.provider ?: return
        if (current.busy) return
        val token = current.token.trim()
        if (token.length < MIN_TOKEN) {
            mutable.value = current.copy(error = "That does not look like a token. Paste the whole thing.")
            return
        }
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.saveToken(session, provider, token)) {
                // Connected now: read the list again, which also clears what he typed.
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun askDisconnect(app: AppDto) {
        val current = ready() ?: return
        if (app.provider == null || !app.connected) return
        mutable.value = current.copy(confirmDisconnect = app, tokenFor = null, token = "", error = null)
    }

    fun cancelDisconnect() {
        val current = ready() ?: return
        mutable.value = current.copy(confirmDisconnect = null)
    }

    fun confirmDisconnect() {
        val current = ready() ?: return
        val provider = current.confirmDisconnect?.provider ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.removeConnection(session, provider)) {
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismissError() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null)
    }
}
