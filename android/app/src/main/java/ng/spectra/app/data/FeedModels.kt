package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class FeedItemDto(
    val id: Long,
    val title: String,
    val why: String,
    val goal: String,
    val topic: String = "",
    val status: String = "new",
    val createdAt: Long = 0,
)

@Serializable
data class FeedResponse(val enabled: Boolean = true, val items: List<FeedItemDto> = emptyList(), val refreshesLeft: Int = 0)

@Serializable
data class StartedIdea(val runId: Long)

@Serializable
data class RefreshResult(val added: Int = 0)

@Serializable
data class FeedVote(val vote: String)

@Serializable
data class FeedSwitch(val enabled: Boolean)
