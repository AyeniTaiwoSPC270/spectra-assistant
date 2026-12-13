package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One row of the history. [main] is the shared stream she also keeps on WhatsApp and Telegram. */
@Serializable
data class ChatSummaryDto(
    val id: String,
    val title: String,
    val pinned: Boolean = false,
    val main: Boolean = false,
    val updatedAt: Long = 0,
    val preview: String = "",
    val unread: Int = 0,
)

@Serializable
data class ChatsResponse(val items: List<ChatSummaryDto> = emptyList())

@Serializable
data class CreateChatRequest(val incognito: Boolean = false)

@Serializable
data class ChatCreatedDto(val id: String, val title: String = "New chat", val incognito: Boolean = false)

@Serializable
data class PatchChatRequest(val title: String? = null, val pinned: Boolean? = null)

@Serializable
data class ChatPatchedDto(val id: String, val title: String = "", val pinned: Boolean = false)

/** The app's separate chats: list and search, start one (saved or incognito), rename, pin, delete. */
interface ChatsGateway {
    suspend fun chats(session: Session, query: String = ""): ApiResult<List<ChatSummaryDto>>
    suspend fun createChat(session: Session, incognito: Boolean): ApiResult<ChatCreatedDto>
    suspend fun renameChat(session: Session, id: String, title: String): ApiResult<ChatPatchedDto>
    suspend fun pinChat(session: Session, id: String, pinned: Boolean): ApiResult<ChatPatchedDto>
    suspend fun deleteChat(session: Session, id: String): ApiResult<Unit>
}
