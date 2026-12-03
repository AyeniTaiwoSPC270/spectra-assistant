package ng.spectra.app.ui.work

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.Load
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.WorkGateway
import ng.spectra.app.data.WorkRepository
import ng.spectra.app.data.WorkSnapshot
import java.time.ZoneId

sealed interface WorkUi {
    data object Loading : WorkUi
    data class Unreachable(val message: String) : WorkUi
    data class Ready(
        val needs: List<ApprovalDto>,
        val running: List<RunCardDto>,
        /** Every task the server told us about, by id, so a chat reply can show the state of the task it started. */
        val all: Map<Long, RunCardDto>,
        val groups: List<TimelineGroup>,
        val spend: String,
        val busy: Set<String>,
        val error: String?,
        /** True when the numbers on screen are the last good ones and the server cannot be reached now. */
        val offline: Boolean,
    ) : WorkUi
}

fun approvalKey(approval: ApprovalDto) = "${approval.kind}:${approval.id}"

private val Finished = setOf("done", "failed", "cancelled")

@OptIn(ExperimentalCoroutinesApi::class)
class WorkViewModel(
    private val repository: WorkRepository,
    private val gateway: WorkGateway,
    private val sessions: SessionManager,
    private val now: () -> Long = System::currentTimeMillis,
    private val zone: ZoneId = ZoneId.systemDefault(),
) : ViewModel() {
    private val kick = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val busy = MutableStateFlow<Set<String>>(emptySet())
    private val error = MutableStateFlow<String?>(null)

    /** The last good snapshot, kept so a refresh in progress never blanks the screen. */
    private var shown: WorkSnapshot? = null

    val ui: StateFlow<WorkUi> = combine(
        sessions.session.filterNotNull().flatMapLatest { session -> repository.observe(session, kick) }
            .onEach { if (it is Load.SignedOut) sessions.clear() },
        busy,
        error,
    ) { load, busyNow, errorNow -> map(load, busyNow, errorNow) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), WorkUi.Loading)

    private fun map(load: Load<WorkSnapshot>, busyNow: Set<String>, errorNow: String?): WorkUi = when (load) {
        Load.Loading -> shown?.let { ready(it, busyNow, errorNow, offline = false) } ?: WorkUi.Loading
        is Load.Ready -> {
            shown = load.value
            ready(load.value, busyNow, errorNow, offline = false)
        }
        is Load.Failed -> {
            val last = load.last ?: shown
            if (last != null) ready(last, busyNow, errorNow, offline = true) else WorkUi.Unreachable(messageFor(load.kind))
        }
        Load.SignedOut -> WorkUi.Loading
    }

    private fun ready(snapshot: WorkSnapshot, busyNow: Set<String>, errorNow: String?, offline: Boolean) = WorkUi.Ready(
        needs = snapshot.approvals,
        // A plan waiting for a go-ahead is in Needs you; everything else open is on the go.
        running = snapshot.runs.filter { it.state !in Finished && !it.waitingForPlan },
        all = snapshot.runs.associateBy { it.id },
        groups = TimelineGrouper.group(snapshot.timeline.entries, now(), zone),
        spend = Money.spentToday(snapshot.timeline.spend.todayUsd),
        busy = busyNow,
        error = errorNow,
        offline = offline,
    )

    private fun messageFor(kind: FailureKind) = when (kind) {
        FailureKind.Unreachable -> "Cannot reach the server. Is Tailscale on?"
        else -> "Something went wrong on the server."
    }

    fun approve(approval: ApprovalDto) = decide(approval, approve = true)

    fun reject(approval: ApprovalDto) = decide(approval, approve = false)

    private fun decide(approval: ApprovalDto, approve: Boolean) {
        val session = sessions.session.value ?: return
        val key = approvalKey(approval)
        if (key in busy.value) return
        busy.update { it + key }
        error.value = null
        viewModelScope.launch {
            val result = gateway.decide(session, approval, approve)
            if (result is ApiResult.Failed) {
                if (result.kind == FailureKind.Unauthorized) sessions.clear()
                // Someone else may have decided it already; the message says so and the refresh drops it.
                error.value = result.message
            }
            kick.tryEmit(Unit)
            busy.update { it - key }
        }
    }

    fun dismissError() {
        error.value = null
    }

    fun refresh() {
        kick.tryEmit(Unit)
    }
}
