package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One thing she remembers. `source` is "owner_told" (he said it) or "auto" (she picked it up). */
@Serializable
data class MemoryDto(
    val id: Long,
    val content: String,
    val tags: List<String> = emptyList(),
    val source: String,
    val kind: String = "fact",
    val age: String = "",
    val volatile: Boolean = false,
    val expiresAt: Long? = null,
)

@Serializable
data class ProfileDto(val id: Long, val content: String)

@Serializable
data class LessonDto(val id: Long, val kind: String, val text: String)

@Serializable
data class MemoryCounts(val told: Int = 0, val auto: Int = 0)

@Serializable
data class MemoryResponse(
    val profile: List<ProfileDto> = emptyList(),
    val items: List<MemoryDto> = emptyList(),
    val lessons: List<LessonDto> = emptyList(),
    val counts: MemoryCounts = MemoryCounts(),
)

@Serializable
data class MemoryEdit(val content: String)

@Serializable
data class DeletedCount(val deleted: Int = 0)
