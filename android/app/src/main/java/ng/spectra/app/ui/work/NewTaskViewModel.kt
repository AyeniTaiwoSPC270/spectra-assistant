package ng.spectra.app.ui.work

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.WorkGateway

class NewTaskViewModel(
    private val gateway: WorkGateway,
    private val sessions: SessionManager,
    private val prefs: Preferences,
) : ViewModel() {
    data class State(
        val open: Boolean = false,
        val goal: String = "",
        /** Whether this task shows its plan before it starts. It begins as the owner's setting; changing it here is for this task only. */
        val plansFirst: Boolean = true,
        val busy: Boolean = false,
        val error: String? = null,
        /** The id of the task just started, until the screen has taken it to open the task. */
        val started: Long? = null,
    )

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun open() {
        mutable.value = State(open = true, plansFirst = prefs.plansFirst)
    }

    fun dismiss() = mutable.update { it.copy(open = false) }

    fun onGoal(text: String) = mutable.update { it.copy(goal = text, error = null) }

    fun setPlansFirst(on: Boolean) = mutable.update { it.copy(plansFirst = on) }

    fun consumeStarted() = mutable.update { it.copy(started = null) }

    fun start() {
        val current = mutable.value
        if (current.busy) return
        val goal = current.goal.trim()
        if (goal.length < 4) return fail("Tell me a little more about what to get done.")
        val session = sessions.session.value ?: return
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = gateway.startRun(session, goal, current.plansFirst)) {
                is ApiResult.Ok -> mutable.update { it.copy(open = false, busy = false, goal = "", started = result.value.id) }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    fail(result.message)
                }
            }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
