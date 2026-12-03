package ng.spectra.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

@Serializable
data class TranscribeResponse(val text: String = "", val language: String = "", val durationSeconds: Double? = null)

@Serializable
data class VoiceUrl(val url: String)

@Serializable
data class VoiceText(val text: String)

/** Something she asked this phone for. `args` is whatever the capability takes; the phone validates it again. */
@Serializable
data class PhoneRequestDto(val id: Long, val capability: String, val args: JsonObject = JsonObject(emptyMap()), val createdAt: Long = 0)

@Serializable
data class PhoneRequestsResponse(val items: List<PhoneRequestDto> = emptyList())

@Serializable
data class PhoneAnswer(val status: String, val result: JsonElement? = null)

/** A text or a link handed over from another app. Null fields are left out of the request. */
@Serializable
data class ShareTextRequest(
    val channel: String,
    val text: String? = null,
    val url: String? = null,
    val title: String? = null,
    val note: String? = null,
)
