package ng.spectra.app.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import ng.spectra.app.data.ChatChannel
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.ChatState
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel

class ChatViewModel(
    private val repository: ChatRepository,
    private val sessions: SessionManager,
    val channelId: String,
    private val title: String,
    private val teammate: TeammateModel?,
    private val canGoBack: Boolean,
    private val incognito: Boolean = false,
    /** What was typed on the New chat screen: sent once, as soon as this chat is open. */
    private var firstMessage: String? = null,
) : ViewModel() {
    private val composer = MutableStateFlow("")
    private var open: ChatChannel? = null

    /**
     * The channel is opened while something is watching and closed a few seconds after the
     * last watcher leaves, so a screen nobody is looking at does no polling and holds no
     * connection. Sending only works while the screen is watched, which is the only time a
     * button can be tapped.
     */
    val ui: StateFlow<ChatUi> = channelFlow {
        val session = sessions.session.value ?: return@channelFlow
        val opened = repository.open(session, channelId, this)
        open = opened
        firstMessage?.let {
            firstMessage = null
            opened.send(it)
        }
        try {
            combine(opened.state.onEach { if (it.signedOut) sessions.clear() }, composer) { state, text -> toUi(state, text) }
                .collect { send(it) }
        } finally {
            open = null
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(ChatState(), ""))

    fun onText(text: String) {
        composer.value = text
    }

    fun send() {
        val text = composer.value
        if (text.isBlank()) return
        composer.value = ""
        open?.send(text)
    }

    /** The word she stops on, sent through the same door as any message. */
    fun stop() {
        open?.send("stop")
    }

    fun retry(key: String) {
        open?.retry(key)
    }

    private fun toUi(state: ChatState, text: String) = ChatUi(
        title = title,
        canGoBack = canGoBack,
        teammate = teammate,
        messages = state.messages,
        composer = text,
        loading = state.loading,
        loadFailed = state.loadFailed,
        waiting = state.waiting,
        avatar = if (state.waiting) CharState.Thinking else CharState.Idle,
        progress = state.progress,
        reveal = state.reveal,
        incognito = incognito,
    )
}
