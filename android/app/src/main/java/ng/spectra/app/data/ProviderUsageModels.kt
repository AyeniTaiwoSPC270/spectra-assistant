package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** A quota the provider itself reported: how much of its limit is used and when the window resets. */
@Serializable
data class ProviderQuotaDto(
    val unit: String = "requests",
    val limit: Long = 0,
    val used: Long = 0,
    val percent: Int = 0,
    val resetsAt: Long = 0,
    val asOf: Long = 0,
)

@Serializable
data class ProviderUsageDto(
    val provider: String,
    val calls: Int = 0,
    val failed: Int = 0,
    val tokensIn: Long = 0,
    val tokensOut: Long = 0,
    val costUsd: Double = 0.0,
    val spendKnown: Boolean = true,
    val models: List<ModelUsageDto> = emptyList(),
    /** Null when the provider has not told us a limit: totals are shown with no bar. */
    val quota: ProviderQuotaDto? = null,
)

@Serializable
data class ProviderUsageResponse(
    val days: Int = 30,
    val providers: List<ProviderUsageDto> = emptyList(),
    val total: ModelUsageTotalDto = ModelUsageTotalDto(),
)

/** One request to one model: when, what for, and the numbers. No words from any chat. */
@Serializable
data class RequestLogDto(
    val at: Long,
    val purpose: String = "chat",
    val ok: Boolean = true,
    val tokensIn: Long = 0,
    val tokensOut: Long = 0,
    val costUsd: Double = 0.0,
    val audioSeconds: Double = 0.0,
    val chars: Long = 0,
)

@Serializable
data class RequestLogResponse(val items: List<RequestLogDto> = emptyList())

interface ProviderUsageGateway {
    suspend fun providerUsage(session: Session, days: Int): ApiResult<ProviderUsageResponse>
    suspend fun requestLog(session: Session, provider: String, model: String): ApiResult<RequestLogResponse>
}
