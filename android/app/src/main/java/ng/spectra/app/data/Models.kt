package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class PairRequest(val code: String, val name: String)

@Serializable
data class PairResponse(val ok: Boolean = true, val token: String, val deviceId: Int, val name: String)

@Serializable
data class ErrorEnvelope(val error: ErrorBody)

@Serializable
data class ErrorBody(val code: String = "", val message: String = "")

@Serializable
data class HomeResponse(
    val generatedAt: Long,
    val spectra: SpectraSummary,
    val today: TodaySummary,
    val channels: List<ChannelDto>,
    /** True while the owner has paused her; added last so every existing call keeps its meaning. */
    val paused: Boolean = false,
)

@Serializable
data class SpectraSummary(val state: String)

@Serializable
data class TodaySummary(val needsYou: Int, val running: Int, val done: Int)

@Serializable
data class ChannelDto(
    val id: String,
    val name: String,
    val agent: TeammateDto? = null,
    val preview: String = "",
    val badge: BadgeDto? = null,
    val state: String = "idle",
)

@Serializable
data class TeammateDto(val name: String, val look: LookDto)

@Serializable
data class LookDto(val shape: Int, val hue: Int)

@Serializable
data class BadgeDto(val kind: String, val text: String)

/** One server-sent event: its name and its raw JSON body. */
data class ServerEvent(val type: String, val data: String)

@Serializable
data class MessageDto(val id: Long, val role: String, val agent: String? = null, val text: String, val ts: Long, val runId: Long? = null)

@Serializable
data class MessagesResponse(val items: List<MessageDto>, val hasMore: Boolean = false)

@Serializable
data class SendRequest(val text: String, val model: String? = null, val effort: String? = null)

@Serializable
data class SendResponse(val accepted: Boolean = true, val messageId: Long? = null)

@Serializable
data class CreateChannelRequest(val name: String, val agent: String? = null)

@Serializable
data class ChannelCreated(val id: Long, val name: String, val agent: String? = null)

@Serializable
data class ReadRequest(val through: Long)

@Serializable
data class AgentDto(val name: String, val role: String = "")

@Serializable
data class AgentsResponse(val items: List<AgentDto> = emptyList())
