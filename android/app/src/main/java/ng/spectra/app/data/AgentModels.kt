package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class PersonaDto(val text: String = "", val chars: Int = 0, val max: Int = 8000)

@Serializable
data class InstructionDto(val id: Long, val text: String)

/** What he can shape about her. The nickname she uses for him is hers to choose, so it is only shown. */
@Serializable
data class AgentResponse(
    val persona: PersonaDto = PersonaDto(),
    val nickname: String? = null,
    val instructions: List<InstructionDto> = emptyList(),
)

@Serializable
data class PersonaWrite(val text: String)

@Serializable
data class InstructionWrite(val text: String)
