package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** What one model has used over the window: tokens in and out, and spend (a lower bound when [spendKnown] is false). */
@Serializable
data class ModelUsageDto(
    val provider: String,
    val model: String,
    val calls: Int = 0,
    val failed: Int = 0,
    val tokensIn: Long = 0,
    val tokensOut: Long = 0,
    val audioSeconds: Long = 0,
    val chars: Long = 0,
    val costUsd: Double = 0.0,
    val spendKnown: Boolean = true,
)

@Serializable
data class ModelUsageTotalDto(
    val calls: Int = 0,
    val failed: Int = 0,
    val tokensIn: Long = 0,
    val tokensOut: Long = 0,
    val audioSeconds: Long = 0,
    val chars: Long = 0,
    val costUsd: Double = 0.0,
    val spendKnown: Boolean = true,
)

@Serializable
data class ModelUsageResponse(
    val days: Int = 30,
    val items: List<ModelUsageDto> = emptyList(),
    val total: ModelUsageTotalDto = ModelUsageTotalDto(),
)

interface ModelUsageGateway {
    suspend fun modelUsage(session: Session, days: Int): ApiResult<ModelUsageResponse>
}
