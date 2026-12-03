package ng.spectra.app.share

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.ShareGateway
import ng.spectra.app.data.SpectraGateway

/** Reads a shared file's bytes. The sheet never holds them longer than it takes to send. */
fun interface FileReader {
    suspend fun read(uri: Uri): ByteArray?
}

private const val MAX_BYTES = 15L * 1024 * 1024
private val Supported = setOf("image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain", "text/markdown", "text/csv", "application/json")

class ShareViewModel(
    private val gateway: ShareGateway,
    private val home: SpectraGateway,
    private val sessions: SessionManager,
    private val files: FileReader,
) : ViewModel() {
    data class Target(val id: String, val name: String)

    data class State(
        val items: List<ShareItem> = emptyList(),
        val targets: List<Target> = listOf(Target("general", "#general")),
        val chosen: String = "general",
        val note: String = "",
        val busy: Boolean = false,
        val error: String? = null,
        val sent: Boolean = false,
    )

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun load(items: List<ShareItem>) {
        mutable.value = State(items = items)
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            val channels = (home.home(session) as? ApiResult.Ok)?.value?.channels ?: return@launch
            mutable.update { it.copy(targets = channels.map { channel -> Target(channel.id, channel.name) }) }
        }
    }

    fun choose(id: String) = mutable.update { it.copy(chosen = id) }

    fun onNote(text: String) = mutable.update { it.copy(note = text, error = null) }

    fun send() {
        val current = mutable.value
        if (current.busy || current.items.isEmpty()) return
        val session = sessions.session.value ?: return fail("Pair this phone first.")
        // Refused before anything is read or sent, so a too-big file costs nothing.
        current.items.filterIsInstance<ShareItem.File>().forEach { file ->
            if (file.size > MAX_BYTES) return fail("That one is too big to hand over (15 MB limit).")
            if (file.mime !in Supported) return fail("I cannot take that kind of file yet.")
        }
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val note = current.note.trim().takeIf { it.isNotEmpty() }
            for ((index, item) in current.items.withIndex()) {
                // His note goes with the first thing only; the rest follow it.
                val withNote = if (index == 0) note else null
                val result = when (item) {
                    is ShareItem.Text -> gateway.shareText(session, current.chosen, item.text, null, null, withNote)
                    is ShareItem.Link -> gateway.shareText(session, current.chosen, null, item.url, item.title, withNote)
                    is ShareItem.File -> {
                        val bytes = files.read(item.uri)
                        if (bytes == null) ApiResult.Failed(FailureKind.Rejected, "I could not open ${item.name}.") else gateway.shareFile(session, current.chosen, item.name, item.mime, bytes, withNote)
                    }
                }
                if (result is ApiResult.Failed) {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    return@launch fail(result.message)
                }
            }
            mutable.update { it.copy(busy = false, sent = true) }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
