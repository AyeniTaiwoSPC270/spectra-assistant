package ng.spectra.app.ui.chat

import ng.spectra.app.data.ChatMessage
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.TeammateModel

data class ChatUi(
    val title: String,
    val canGoBack: Boolean,
    /** The blob shown beside this channel's teammate messages; null means Spectra's own face is used. */
    val teammate: TeammateModel?,
    val messages: List<ChatMessage>,
    val composer: String,
    val loading: Boolean,
    val loadFailed: Boolean,
    val waiting: Boolean,
    val avatar: CharState,
) {
    val canSend: Boolean get() = composer.isNotBlank()
}
