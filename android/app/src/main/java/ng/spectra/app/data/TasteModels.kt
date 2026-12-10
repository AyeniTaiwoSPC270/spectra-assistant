package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class StyleGuideDto(val palette: List<String> = emptyList(), val fonts: List<String> = emptyList(), val notes: String = "")

@Serializable
data class TraitDto(val trait: String, val score: Double = 0.0)

/** What she has learned about his taste: the style guide she designs to, and which way his picks lean. */
@Serializable
data class TasteResponse(
    val guide: StyleGuideDto? = null,
    val picks: Int = 0,
    val likes: List<TraitDto> = emptyList(),
    val dislikes: List<TraitDto> = emptyList(),
)

interface TasteGateway {
    suspend fun taste(session: Session): ApiResult<TasteResponse>
}
