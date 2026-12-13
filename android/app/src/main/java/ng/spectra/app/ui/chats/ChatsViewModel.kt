package ng.spectra.app.ui.chats

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatCreatedDto
import ng.spectra.app.data.ChatSummaryDto
import ng.spectra.app.data.ChatsGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager

data class ChatsUi(
    val items: List<ChatSummaryDto> = emptyList(),
    val query: String = "",
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** One line for the person when something they asked for did not happen; cleared when they dismiss it. */
    val notice: String? = null,
) {
    val searching: Boolean get() = query.isNotBlank()
}

/** The history in the drawer: list, search, rename, pin, delete, and starting a chat. Nothing is kept on the phone. */
class ChatsViewModel(
    private val gateway: ChatsGateway,
    private val sessions: SessionManager,
    private val searchDelayMs: Long = 250,
) : ViewModel() {
    private val mutable = MutableStateFlow(ChatsUi())
    val ui: StateFlow<ChatsUi> = mutable.asStateFlow()
    private var search: Job? = null

    /** Re-reads the history, keeping any search that is open. Called when the drawer opens and after a change. */
    fun load() {
        val session = sessions.session.value ?: return
        viewModelScope.launch { fetch(session, mutable.value.query) }
    }

    fun onQuery(text: String) {
        mutable.update { it.copy(query = text) }
        val session = sessions.session.value ?: return
        search?.cancel()
        search = viewModelScope.launch {
            // A pause after the last key, so typing does not ask the server once per letter.
            if (text.isNotBlank()) delay(searchDelayMs)
            fetch(session, text)
        }
    }

    /** Starts a new chat. [onReady] gets it once the server has made it; on failure the person is told and nothing opens. */
    fun create(incognito: Boolean, onFailed: () -> Unit = {}, onReady: (ChatCreatedDto) -> Unit) {
        val session = sessions.session.value ?: return onFailed()
        viewModelScope.launch {
            when (val result = gateway.createChat(session, incognito)) {
                is ApiResult.Ok -> {
                    onReady(result.value)
                    if (!incognito) fetch(session, mutable.value.query)
                }
                is ApiResult.Failed -> {
                    fail(result, "I could not start a chat. Check the connection and try again.")
                    onFailed()
                }
            }
        }
    }

    fun rename(id: String, title: String) {
        val clean = title.trim()
        if (clean.isEmpty()) return
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.renameChat(session, id, clean)) {
                is ApiResult.Ok -> fetch(session, mutable.value.query)
                is ApiResult.Failed -> fail(result, "I could not rename that chat.")
            }
        }
    }

    fun pin(id: String, pinned: Boolean) {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.pinChat(session, id, pinned)) {
                is ApiResult.Ok -> fetch(session, mutable.value.query)
                is ApiResult.Failed -> fail(result, "I could not ${if (pinned) "pin" else "unpin"} that chat.")
            }
        }
    }

    /** Deletes a chat. [onGone] runs whether it was deleted or was already gone, so an open screen can close. */
    fun delete(id: String, onGone: () -> Unit = {}) {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.deleteChat(session, id)) {
                is ApiResult.Ok -> {
                    onGone()
                    fetch(session, mutable.value.query)
                }
                is ApiResult.Failed -> if (result.code == "NO_CHANNEL") {
                    onGone()
                    fetch(session, mutable.value.query)
                } else {
                    fail(result, "I could not delete that chat.")
                }
            }
        }
    }

    fun dismissNotice() = mutable.update { it.copy(notice = null) }

    private suspend fun fetch(session: Session, query: String) {
        when (val result = gateway.chats(session, query)) {
            // A slow answer to an old search must not replace the answer to the one on screen now.
            is ApiResult.Ok -> mutable.update { if (it.query == query) it.copy(items = result.value, loading = false, failed = false) else it }
            is ApiResult.Failed -> {
                if (result.kind == FailureKind.Unauthorized) sessions.clear()
                mutable.update { it.copy(loading = false, failed = it.items.isEmpty()) }
            }
        }
    }

    private fun fail(result: ApiResult.Failed, line: String) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        mutable.update { it.copy(notice = line) }
    }
}
