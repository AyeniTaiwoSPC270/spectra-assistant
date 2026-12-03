package ng.spectra.app.ui.agent

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.AgentGateway
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InstructionDto
import ng.spectra.app.data.SessionManager

const val INSTRUCTION_MAX = 200

sealed interface AgentUi {
    data object Loading : AgentUi
    data class Unreachable(val message: String) : AgentUi
    data class Ready(
        /** What is saved on the server. */
        val persona: String,
        /** What is in the box now. */
        val draft: String,
        val max: Int,
        val nickname: String?,
        val instructions: List<InstructionDto>,
        val instructionDraft: String = "",
        val busy: Boolean = false,
        val error: String? = null,
        val saved: Boolean = false,
    ) : AgentUi {
        val tooLong: Boolean get() = draft.trim().length > max
        val canSave: Boolean get() = !busy && draft.trim().isNotEmpty() && !tooLong && draft.trim() != persona
        // Her persona is private; it is left out of the printed form.
        override fun toString() = "Ready(personaChars=${persona.length}, draftChars=${draft.length}, instructions=${instructions.size}, busy=$busy, error=$error, saved=$saved)"
    }
}

/**
 * What he can shape about her: her persona and her standing instructions. Her name is fixed, and the
 * nickname she uses for him is hers to choose, so it is only shown.
 */
class AgentViewModel(
    private val gateway: AgentGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<AgentUi>(AgentUi.Loading)
    val ui: StateFlow<AgentUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is AgentUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun fetch(showLoading: Boolean, keepInstruction: String = "") {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = AgentUi.Loading
        viewModelScope.launch {
            when (val result = gateway.agent(session)) {
                is ApiResult.Ok -> {
                    val keep = ready()
                    val persona = result.value.persona
                    mutable.value = AgentUi.Ready(
                        persona = persona.text,
                        // A change he has typed and not saved survives a reload.
                        draft = if (keep != null && keep.draft != keep.persona) keep.draft else persona.text,
                        max = persona.max,
                        nickname = result.value.nickname,
                        instructions = result.value.instructions,
                        instructionDraft = keepInstruction,
                    )
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is AgentUi.Ready) current.copy(busy = false, error = result.message) else AgentUi.Unreachable(result.message)
    }

    private fun ready(): AgentUi.Ready? = mutable.value as? AgentUi.Ready

    fun onPersona(text: String) {
        val current = ready() ?: return
        mutable.value = current.copy(draft = text, saved = false, error = null)
    }

    fun savePersona() {
        val current = ready() ?: return
        if (current.busy) return
        val text = current.draft.trim()
        if (text.isEmpty()) {
            mutable.value = current.copy(error = "Her persona cannot be empty.")
            return
        }
        if (text.length > current.max) {
            mutable.value = current.copy(error = "That is ${text.length} characters and she can hold ${current.max}. Shorten it first.")
            return
        }
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null, saved = false)
        viewModelScope.launch {
            when (val result = gateway.savePersona(session, text)) {
                is ApiResult.Ok -> ready()?.let { now -> mutable.value = now.copy(persona = text, draft = text, busy = false, saved = true) }
                // The draft stays in the box so nothing he wrote is lost.
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun onInstruction(text: String) {
        val current = ready() ?: return
        mutable.value = current.copy(instructionDraft = text, error = null)
    }

    fun addInstruction() {
        val current = ready() ?: return
        val text = current.instructionDraft.trim()
        if (current.busy || text.isEmpty()) return
        if (text.length > INSTRUCTION_MAX) {
            mutable.value = current.copy(error = "Keep an instruction under $INSTRUCTION_MAX characters.")
            return
        }
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.addInstruction(session, text)) {
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dropInstruction(id: Long) {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.dropInstruction(session, id)) {
                is ApiResult.Ok -> ready()?.let { now -> mutable.value = now.copy(busy = false, instructions = now.instructions.filterNot { it.id == id }) }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun dismissError() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null)
    }
}
