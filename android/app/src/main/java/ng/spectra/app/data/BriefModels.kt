package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One line of the morning brief, with why it is there and what to mute to stop seeing it. */
@Serializable
data class BriefItemDto(val id: String, val text: String, val why: String, val mute: String? = null)

@Serializable
data class BriefSectionDto(val id: String, val title: String, val items: List<BriefItemDto> = emptyList())

/** The brief as it would read right now, plus what he has muted from it. */
@Serializable
data class BriefDto(
    val generatedAt: Long = 0,
    val sections: List<BriefSectionDto> = emptyList(),
    val notes: List<String> = emptyList(),
    val muted: List<String> = emptyList(),
)

@Serializable
data class MuteRequest(val key: String)

@Serializable
data class MutedResponse(val muted: List<String> = emptyList())
