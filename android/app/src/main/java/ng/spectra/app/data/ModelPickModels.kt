package ng.spectra.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

/** One chat model he can pick in the message box. [route] is the server's own name for it. */
@Serializable
data class ChatModelDto(
    val route: String,
    val provider: String,
    val id: String,
    val name: String,
    val supportsEffort: Boolean = false,
)

@Serializable
data class ChatModelsResponse(val items: List<ChatModelDto> = emptyList())

/** How hard a thinking model works before it answers. */
enum class Effort(val key: String, val label: String) { Low("low", "Low"), Medium("medium", "Medium"), High("high", "High") }

/** What goes with a message: the model he picked and its thinking level. Both null is Auto. */
data class SendPick(val model: String? = null, val effort: String? = null)

interface ModelPickGateway {
    suspend fun chatModels(session: Session): ApiResult<ChatModelsResponse>
}

/**
 * The model he has picked for his messages, and the models there are to pick from. Auto (no route) is the
 * default: Spectra's router chooses. The pick lasts until the app is closed, and applies to every chat.
 */
class ModelPickStore {
    private val models = MutableStateFlow<List<ChatModelDto>>(emptyList())
    private val route = MutableStateFlow<String?>(null)
    private val level = MutableStateFlow(Effort.Medium)

    val available: StateFlow<List<ChatModelDto>> = models.asStateFlow()
    val selectedRoute: StateFlow<String?> = route.asStateFlow()
    val effort: StateFlow<Effort> = level.asStateFlow()

    fun setModels(list: List<ChatModelDto>) {
        models.value = list
        // A model the server no longer offers falls back to Auto rather than being sent and refused.
        if (route.value != null && list.none { it.route == route.value }) route.value = null
    }

    fun select(chosen: String?) {
        route.value = chosen
    }

    fun setEffort(value: Effort) {
        level.value = value
    }

    fun selected(): ChatModelDto? = models.value.firstOrNull { it.route == route.value }

    /** What to attach to the next message. Effort only goes with a model that takes one. */
    fun sendPick(): SendPick {
        val chosen = selected() ?: return SendPick()
        return SendPick(chosen.route, if (chosen.supportsEffort) level.value.key else null)
    }
}
