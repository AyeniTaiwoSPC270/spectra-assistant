package ng.spectra.app.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AttachKind
import ng.spectra.app.data.Attachment
import ng.spectra.app.data.AttachmentReader
import ng.spectra.app.data.AttachmentResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.ShareGateway
import ng.spectra.app.voice.ClipRecorder

data class AttachUi(
    val attachment: Attachment? = null,
    val menuOpen: Boolean = false,
    val reading: Boolean = false,
    val sending: Boolean = false,
    val recording: Boolean = false,
    val error: String? = null,
    /** How many have gone, so the chat knows to clear its message box and look again. */
    val sent: Int = 0,
) {
    // The bytes of what he picked are never printed.
    override fun toString() = "AttachUi(attachment=${attachment?.name}, menuOpen=$menuOpen, reading=$reading, sending=$sending, recording=$recording, error=$error, sent=$sent)"
}

/**
 * Something to go with a chat message: a picture (from the gallery or the camera), a file, or a voice
 * note. It is read here, shown as a chip he can remove, and sent through the same door as anything handed
 * to her from another app. A voice note is recorded only while this screen is open and visibly recording,
 * and it is dropped if he leaves.
 */
class AttachViewModel(
    private val reader: AttachmentReader,
    private val share: ShareGateway,
    private val sessions: SessionManager,
    private val channelId: String,
    private val recorder: ClipRecorder,
) : ViewModel() {
    private val mutable = MutableStateFlow(AttachUi())
    val ui: StateFlow<AttachUi> = mutable.asStateFlow()

    fun openMenu() {
        mutable.value = mutable.value.copy(menuOpen = true, error = null)
    }

    fun closeMenu() {
        mutable.value = mutable.value.copy(menuOpen = false)
    }

    fun pick(uri: String) {
        mutable.value = mutable.value.copy(menuOpen = false, reading = true, error = null)
        viewModelScope.launch {
            val result = reader.read(uri)
            val now = mutable.value
            mutable.value = when (result) {
                is AttachmentResult.Ok -> now.copy(reading = false, attachment = result.attachment)
                AttachmentResult.TooBig -> now.copy(reading = false, error = "That one is too big (15 MB limit).")
                AttachmentResult.Unsupported -> now.copy(reading = false, error = "I can't take that kind of file yet.")
                AttachmentResult.Unreadable -> now.copy(reading = false, error = "I couldn't open that. Try picking it again.")
            }
        }
    }

    /** Said in the bar: something stopped an attachment before it began. */
    fun notice(message: String) {
        mutable.value = mutable.value.copy(menuOpen = false, error = message)
    }

    fun clear() {
        mutable.value = mutable.value.copy(attachment = null, error = null)
    }

    fun dismissError() {
        mutable.value = mutable.value.copy(error = null)
    }

    /** Starts recording a voice note. False when the microphone could not be started. */
    fun startVoice(): Boolean {
        val current = mutable.value
        if (current.recording || current.sending) return false
        if (!recorder.start()) {
            mutable.value = current.copy(menuOpen = false, error = "I couldn't start the microphone.")
            return false
        }
        mutable.value = current.copy(menuOpen = false, recording = true, attachment = null, error = null)
        return true
    }

    fun stopVoice() {
        val current = mutable.value
        if (!current.recording) return
        val clip = recorder.stop()
        mutable.value = if (clip == null) {
            current.copy(recording = false, error = "That was too short. Hold on a little longer.")
        } else {
            current.copy(recording = false, attachment = Attachment("voice-note.m4a", "audio/mp4", clip, AttachKind.Voice))
        }
    }

    /** Leaving the screen ends any recording and drops the clip: nothing keeps listening in the background. */
    fun leave() {
        val current = mutable.value
        if (current.recording) {
            recorder.stop()
            mutable.value = current.copy(recording = false)
        }
    }

    /** Sends what was picked with the words he typed as its caption. Nothing goes if nothing was picked. */
    fun send(caption: String) {
        val current = mutable.value
        val attachment = current.attachment ?: return
        if (current.sending) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(sending = true, error = null)
        viewModelScope.launch {
            when (val result = share.shareFile(session, channelId, attachment.name, attachment.mime, attachment.bytes, caption.trim().ifBlank { null })) {
                is ApiResult.Ok -> mutable.value = mutable.value.copy(sending = false, attachment = null, sent = mutable.value.sent + 1)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    // It stays on the chip so he can try again.
                    mutable.value = mutable.value.copy(sending = false, error = result.message)
                }
            }
        }
    }
}
