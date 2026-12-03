package ng.spectra.app.ui.work

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Load
import ng.spectra.app.data.RunActionDto
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.WorkGateway
import ng.spectra.app.data.refreshing

sealed interface RunDetailUi {
    data object Loading : RunDetailUi
    data class Unreachable(val message: String) : RunDetailUi
    data class Ready(
        val run: RunDto,
        val eventCount: Int,
        val waitingOn: List<RunActionDto>,
        val costLine: String,
        val canGoAhead: Boolean,
        val canChange: Boolean,
        val canPause: Boolean,
        val canResume: Boolean,
        /** A task that failed or ran out of time can be picked up again from where it stopped. */
        val canRetry: Boolean = false,
        val canStop: Boolean,
        /** "Change it" is open and taking a note. */
        val changing: Boolean,
        val note: String,
        val confirmStop: Boolean,
        val busy: Boolean,
        val error: String?,
    ) : RunDetailUi
}

private val Finished = setOf("done", "failed", "cancelled")
private const val KICK = "kick"

@OptIn(ExperimentalCoroutinesApi::class)
class RunDetailViewModel(
    private val gateway: WorkGateway,
    private val events: (Session) -> Flow<ServerEvent>,
    private val sessions: SessionManager,
    private val runId: Long,
) : ViewModel() {
    private data class Local(
        val changing: Boolean = false,
        val note: String = "",
        val confirmStop: Boolean = false,
        val busy: Boolean = false,
        val error: String? = null,
    )

    private val kick = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val local = MutableStateFlow(Local())

    /** The last good answer, kept so a refresh in progress never blanks the screen. */
    private var shown: RunDetailResponse? = null

    val ui: StateFlow<RunDetailUi> = combine(
        sessions.session.filterNotNull().flatMapLatest { session -> observe(session) }
            .onEach { if (it is Load.SignedOut) sessions.clear() },
        local,
    ) { load, state -> map(load, state) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RunDetailUi.Loading)

    private fun observe(session: Session): Flow<Load<RunDetailResponse>> =
        refreshing(merge(events(session), kick.map { ServerEvent(KICK, "{}") }), ::wakes) { gateway.run(session, runId) }

    /** Only this task's own events matter here, not every task's. */
    private fun wakes(event: ServerEvent): Boolean = when (event.type) {
        KICK, "run_action" -> true
        "run" -> runCatching { Json.parseToJsonElement(event.data).jsonObject["runId"]?.jsonPrimitive?.longOrNull }.getOrNull() == runId
        else -> false
    }

    private fun map(load: Load<RunDetailResponse>, state: Local): RunDetailUi = when (load) {
        Load.Loading -> shown?.let { ready(it, state) } ?: RunDetailUi.Loading
        is Load.Ready -> {
            shown = load.value
            ready(load.value, state)
        }
        is Load.Failed -> {
            val last = load.last ?: shown
            if (last != null) ready(last, state.copy(error = state.error ?: messageFor(load.kind))) else RunDetailUi.Unreachable(messageFor(load.kind))
        }
        Load.SignedOut -> RunDetailUi.Loading
    }

    private fun messageFor(kind: FailureKind) = when (kind) {
        FailureKind.Unreachable -> "Cannot reach the server. Is Tailscale on?"
        FailureKind.Rejected -> "That task is not there any more."
        else -> "Something went wrong on the server."
    }

    private fun ready(detail: RunDetailResponse, state: Local): RunDetailUi.Ready {
        val run = detail.run
        val waitingPlan = run.planReview && !run.planApproved && run.state == "waiting_approval" && run.steps.isNotEmpty()
        return RunDetailUi.Ready(
            run = run,
            eventCount = detail.events.size,
            waitingOn = detail.actions,
            costLine = Money.runCost(run.costUsd, run.budgetUsd),
            canGoAhead = waitingPlan,
            canChange = run.canChange,
            canPause = run.state == "running" || run.state == "queued",
            // A plan nobody approved cannot be resumed round the review; it needs a go-ahead.
            canResume = run.state == "paused" && !(run.planReview && !run.planApproved),
            canRetry = run.state == "failed",
            canStop = run.state !in Finished,
            changing = state.changing && run.canChange,
            note = state.note,
            confirmStop = state.confirmStop,
            busy = state.busy,
            error = state.error,
        )
    }

    fun goAhead() = act { gateway.goAhead(it, runId) }

    fun pause() = act { gateway.pause(it, runId) }

    fun resume() = act { gateway.resume(it, runId) }

    fun openChange() = local.update { it.copy(changing = true, error = null) }

    fun closeChange() = local.update { it.copy(changing = false, note = "", error = null) }

    fun onNote(text: String) = local.update { it.copy(note = text, error = null) }

    fun change() {
        val note = local.value.note.trim()
        if (note.isEmpty()) {
            local.update { it.copy(error = "Say what should be different.") }
            return
        }
        act { gateway.changePlan(it, runId, note) }
    }

    fun askStop() = local.update { it.copy(confirmStop = true, error = null) }

    fun cancelStop() = local.update { it.copy(confirmStop = false) }

    fun confirmStop() {
        if (!local.value.confirmStop) return
        act { gateway.stop(it, runId) }
    }

    fun retry() {
        kick.tryEmit(Unit)
    }

    private fun act(call: suspend (Session) -> ApiResult<Unit>) {
        val session = sessions.session.value ?: return
        if (local.value.busy) return
        local.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = call(session)) {
                is ApiResult.Ok -> local.value = Local()
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    local.update { it.copy(busy = false, error = result.message) }
                }
            }
            kick.tryEmit(Unit)
        }
    }
}
