package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.LessonDto
import ng.spectra.app.data.MemoryCounts
import ng.spectra.app.data.MemoryDto
import ng.spectra.app.data.MemoryGateway
import ng.spectra.app.data.MemoryResponse
import ng.spectra.app.data.ProfileDto
import ng.spectra.app.data.SessionManager

/** What is being asked to confirm. Every forget asks first, so nothing she remembers is lost by one stray tap. */
sealed interface Forget {
    data class Memory(val id: Long) : Forget
    data class Lesson(val id: Long) : Forget
    data object PickedUp : Forget
}

data class Editing(val id: Long, val text: String)

sealed interface MemoryUi {
    data object Loading : MemoryUi
    data class Unreachable(val message: String) : MemoryUi
    data class Ready(
        val profile: List<ProfileDto>,
        val told: List<MemoryDto>,
        val picked: List<MemoryDto>,
        val lessons: List<LessonDto>,
        val counts: MemoryCounts,
        val confirm: Forget? = null,
        val editing: Editing? = null,
        val busy: Boolean = false,
        val error: String? = null,
        val notice: String? = null,
    ) : MemoryUi
}

/**
 * What she remembers, with where each thing came from: what he told her, or what she picked up on
 * her own. He can fix or forget any of it, and everything she picked up on her own in one go.
 */
class MemoryViewModel(
    private val gateway: MemoryGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<MemoryUi>(MemoryUi.Loading)
    val ui: StateFlow<MemoryUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is MemoryUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean, notice: String? = null) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = MemoryUi.Loading
        viewModelScope.launch {
            when (val result = gateway.memory(session)) {
                is ApiResult.Ok -> mutable.value = ready(result.value, notice)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    val current = mutable.value
                    mutable.value = if (current is MemoryUi.Ready) current.copy(busy = false, error = result.message) else MemoryUi.Unreachable(result.message)
                }
            }
        }
    }

    private fun ready(response: MemoryResponse, notice: String?) = MemoryUi.Ready(
        profile = response.profile,
        told = response.items.filter { it.source == "owner_told" },
        picked = response.items.filter { it.source == "auto" },
        lessons = response.lessons,
        counts = response.counts,
        notice = notice,
    )

    private fun readyOrNull() = mutable.value as? MemoryUi.Ready

    private inline fun editReady(change: (MemoryUi.Ready) -> MemoryUi.Ready) {
        val current = readyOrNull() ?: return
        mutable.value = change(current)
    }

    fun cancel() = editReady { it.copy(confirm = null, editing = null, error = null) }

    fun startEdit(id: Long) = editReady { ready ->
        val item = (ready.told + ready.picked).firstOrNull { it.id == id } ?: return@editReady ready
        ready.copy(editing = Editing(id, item.content), confirm = null, error = null, notice = null)
    }

    fun onEdit(text: String) = editReady { ready ->
        val editing = ready.editing ?: return@editReady ready
        ready.copy(editing = editing.copy(text = text), error = null)
    }

    fun saveEdit() {
        val ready = readyOrNull() ?: return
        val editing = ready.editing ?: return
        if (ready.busy) return
        val text = editing.text.trim()
        if (text.isEmpty()) return editReady { it.copy(error = "Say what I should remember, or forget it instead.") }
        val session = sessions.session.value ?: return
        mutable.value = ready.copy(busy = true, error = null)
        viewModelScope.launch { finish(gateway.editMemory(session, editing.id, text), notice = null) }
    }

    fun askForget(id: Long) = editReady { it.copy(confirm = Forget.Memory(id), editing = null, error = null, notice = null) }

    fun askForgetLesson(id: Long) = editReady { it.copy(confirm = Forget.Lesson(id), editing = null, error = null, notice = null) }

    fun askForgetPicked() = editReady { it.copy(confirm = Forget.PickedUp, editing = null, error = null, notice = null) }

    fun confirmForget() {
        val ready = readyOrNull() ?: return
        val what = ready.confirm ?: return
        if (ready.busy) return
        val session = sessions.session.value ?: return
        mutable.value = ready.copy(busy = true, error = null)
        viewModelScope.launch {
            when (what) {
                is Forget.Memory -> finish(gateway.forgetMemory(session, what.id), notice = null)
                is Forget.Lesson -> finish(gateway.forgetLesson(session, what.id), notice = null)
                Forget.PickedUp -> when (val result = gateway.forgetAuto(session)) {
                    is ApiResult.Ok -> fetch(showLoading = false, notice = forgotPickedUp(result.value))
                    is ApiResult.Failed -> failed(result)
                }
            }
        }
    }

    private fun forgotPickedUp(count: Int) = when (count) {
        0 -> "There was nothing I had picked up on my own."
        1 -> "Forgot 1 thing I picked up on my own."
        else -> "Forgot $count things I picked up on my own."
    }

    private fun finish(result: ApiResult<Unit>, notice: String?) {
        when (result) {
            is ApiResult.Ok -> fetch(showLoading = false, notice = notice)
            is ApiResult.Failed -> failed(result)
        }
    }

    /** The server said no: the item stays where it was, with the reason shown, and the confirm line goes away. */
    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        editReady { it.copy(busy = false, confirm = null, error = result.message) }
    }
}
