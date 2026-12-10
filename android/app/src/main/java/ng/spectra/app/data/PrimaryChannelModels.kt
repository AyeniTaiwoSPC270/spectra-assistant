package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class PrimaryOptionDto(val channel: String, val connected: Boolean)

/** Where she starts things, and which of the channels are up right now. */
@Serializable
data class PrimaryChannelResponse(val primary: String, val options: List<PrimaryOptionDto> = emptyList())

@Serializable
data class PrimaryChannelWrite(val channel: String)

interface PrimaryChannelGateway {
    suspend fun primaryChannel(session: Session): ApiResult<PrimaryChannelResponse>

    /** `channel` is telegram, whatsapp or app. The server refuses one that is not connected. */
    suspend fun setPrimaryChannel(session: Session, channel: String): ApiResult<Unit>
}
