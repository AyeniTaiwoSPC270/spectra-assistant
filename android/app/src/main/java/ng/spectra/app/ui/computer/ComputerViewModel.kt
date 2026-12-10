package ng.spectra.app.ui.computer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ComputerGateway
import ng.spectra.app.data.ComputerStateDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager

sealed interface ComputerUi {
    data object Loading : ComputerUi
    data class Unreachable(val message: String) : ComputerUi
    data class Ready(
        val state: ComputerStateDto,
        /** The latest still of her browser, and how old it is. */
        val shot: ByteArray? = null,
        val shotAge: Int = 0,
        /** True when the server said she is not using the browser, so there is no picture to show. */
        val noShot: Boolean = false,
        /** The address of the screen he has taken over, once it passed the check. Null when he has not. */
        val controlUrl: String? = null,
        val note: String? = null,
        val teaching: Boolean = false,
        val askName: Boolean = false,
        val teachName: String = "",
        /** The routine that teaching just made, so the screen can say where to approve it. Consumed once. */
        val savedRoutine: Long? = null,
        val busy: Boolean = false,
        val error: String? = null,
    ) : ComputerUi {
        // A still of her screen can hold anything; it is never printed.
        override fun toString() = "Ready(shot=${shot?.size ?: 0} bytes, controlUrl=${if (controlUrl != null) "set" else "none"}, teaching=$teaching, busy=$busy, error=$error)"
    }
}

const val POLL_MS = 3_000L
const val NO_SHOT_CODE = "NO_SHOT"

/**
 * A window on her computer: a still of her browser every few seconds while the screen is visible, a way to
 * take her screen over to sign in somewhere (she never sees what he types there), and a way to teach her a
 * routine by doing it once. Watching exists only between startWatching and stopWatching, so a screen nobody
 * is looking at asks for nothing.
 */
class ComputerViewModel(
    private val gateway: ComputerGateway,
    private val sessions: SessionManager,
    private val pollMs: Long = POLL_MS,
) : ViewModel() {
    private val mutable = MutableStateFlow<ComputerUi>(ComputerUi.Loading)
    val ui: StateFlow<ComputerUi> = mutable.asStateFlow()
    private var watching: Job? = null

    fun load() = fetch(showLoading = mutable.value !is ComputerUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = ComputerUi.Loading
        viewModelScope.launch {
            when (val result = gateway.computer(session)) {
                is ApiResult.Ok -> {
                    val keep = ready()
                    mutable.value = (keep ?: ComputerUi.Ready(result.value)).copy(state = result.value, teaching = result.value.teaching.active || keep?.teaching == true, busy = false)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is ComputerUi.Ready) current.copy(busy = false, error = result.message) else ComputerUi.Unreachable(result.message)
    }

    private fun ready(): ComputerUi.Ready? = mutable.value as? ComputerUi.Ready

    /** Starts looking every few seconds. Looking pauses while the screen is taken over, because the viewer is live. */
    fun startWatching() {
        if (watching?.isActive == true) return
        watching = viewModelScope.launch {
            while (isActive) {
                poll()
                delay(pollMs)
            }
        }
    }

    fun stopWatching() {
        watching?.cancel()
        watching = null
    }

    private suspend fun poll() {
        val current = ready() ?: return
        if (current.controlUrl != null) return
        val session = sessions.session.value ?: return
        when (val result = gateway.screenshot(session)) {
            is ApiResult.Ok -> ready()?.let { mutable.value = it.copy(shot = result.value.bytes, shotAge = result.value.ageSeconds, noShot = false) }
            is ApiResult.Failed -> when {
                result.kind == FailureKind.Unauthorized -> sessions.clear()
                result.code == NO_SHOT_CODE -> ready()?.let { mutable.value = it.copy(shot = null, noShot = true) }
                // A failed look is not worth interrupting him for; the last still stays and the next try follows.
                else -> Unit
            }
        }
    }

    fun control() {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, note = null)
        viewModelScope.launch {
            when (val result = gateway.control(session)) {
                is ApiResult.Ok -> ready()?.let { now ->
                    val response = result.value
                    mutable.value = when {
                        !response.reachable -> now.copy(busy = false, note = response.note)
                        !ViewerAddress.allowed(response.url) -> now.copy(busy = false, note = "That address is not one I will open here.")
                        else -> now.copy(busy = false, controlUrl = response.url, note = response.note)
                    }
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun release() {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.release(session)) {
                is ApiResult.Ok -> {
                    ready()?.let { mutable.value = it.copy(busy = false, controlUrl = null, note = null) }
                    fetch(showLoading = false)
                }
                // The viewer stays up, so he can try again.
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun startTeach() {
        val current = ready() ?: return
        if (current.busy || current.teaching) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.teachStart(session)) {
                is ApiResult.Ok -> ready()?.let { mutable.value = it.copy(busy = false, teaching = true) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun askStopTeach() {
        val current = ready() ?: return
        if (current.teaching) mutable.value = current.copy(askName = true, error = null)
    }

    fun onTeachName(text: String) {
        val current = ready() ?: return
        mutable.value = current.copy(teachName = text.take(120))
    }

    fun cancelName() {
        val current = ready() ?: return
        mutable.value = current.copy(askName = false)
    }

    fun stopTeach() {
        val current = ready() ?: return
        if (current.busy || !current.teaching) return
        val name = current.teachName.trim()
        if (name.length < 2) {
            mutable.value = current.copy(error = "Give it a name of a few letters, so you can find it in Routines.")
            return
        }
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.teachStop(session, name)) {
                is ApiResult.Ok -> ready()?.let {
                    mutable.value = it.copy(busy = false, teaching = false, askName = false, teachName = "", savedRoutine = result.value.routineId)
                }
                is ApiResult.Failed -> {
                    // Nothing recorded still ends the session on the server, so there is nothing left to stop.
                    if (result.code == "NOTHING_RECORDED") ready()?.let { mutable.value = it.copy(busy = false, teaching = false, askName = false, teachName = "", error = result.message) }
                    else failed(result)
                }
            }
        }
    }

    fun consumeSaved() {
        val current = ready() ?: return
        mutable.value = current.copy(savedRoutine = null)
    }

    fun dismissError() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null)
    }

    override fun onCleared() {
        stopWatching()
    }
}
