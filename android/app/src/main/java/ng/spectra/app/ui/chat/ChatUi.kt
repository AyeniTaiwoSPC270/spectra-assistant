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
    /** What she is doing right now, while she works on a reply. */
    val progress: String? = null,
    /** The key of the reply to type in because it just arrived. */
    val reveal: String? = null,
    /** An incognito chat: not saved to his history or her memory. The screen says so under the title. */
    val incognito: Boolean = false,
) {
    val canSend: Boolean get() = composer.isNotBlank()
}
