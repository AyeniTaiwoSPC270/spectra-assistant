package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** A teammate as the Team screen needs it, with the look the owner picked. */
@Serializable
data class TeammateFullDto(
    val name: String,
    val role: String,
    val tools: List<String> = emptyList(),
    val look: LookDto,
    val notes: Int = 0,
    val lastJob: String? = null,
    /** What this teammate is on right now, or null when it is idle. An older server never sends it. */
    val working: WorkingDto? = null,
)

@Serializable
data class WorkingDto(val title: String = "", val jobs: Int = 1)

@Serializable
data class TeamResponse(
    val items: List<TeammateFullDto> = emptyList(),
    val limit: Int = 8,
    val groups: List<String> = emptyList(),
)

/** What to send to make or change a teammate. Null fields are left out of the request, not sent as null. */
@Serializable
data class TeammateWrite(
    val name: String? = null,
    val role: String? = null,
    val tools: List<String>? = null,
    val look: LookDto? = null,
)
