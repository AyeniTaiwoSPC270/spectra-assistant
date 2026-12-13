package ng.spectra.app.data

/** The history gateway over a list, with every call recorded and one switch that makes all of them fail. */
class FakeChatsGateway(
    var items: MutableList<ChatSummaryDto> = mutableListOf(ChatSummaryDto("general", "Main", pinned = true, main = true)),
) : ChatsGateway {
    var failWith: ApiResult.Failed? = null
    val calls = mutableListOf<String>()

    override suspend fun chats(session: Session, query: String): ApiResult<List<ChatSummaryDto>> {
        calls += "chats:$query"
        failWith?.let { return it }
        return ApiResult.Ok(items.filter { query.isBlank() || it.title.contains(query, ignoreCase = true) })
    }

    override suspend fun createChat(session: Session, incognito: Boolean): ApiResult<ChatCreatedDto> {
        calls += "create:$incognito"
        failWith?.let { return it }
        if (!incognito) items += ChatSummaryDto("2", "New chat")
        return ApiResult.Ok(ChatCreatedDto(if (incognito) "i-abcdef1234" else "2", "New chat", incognito))
    }

    override suspend fun renameChat(session: Session, id: String, title: String): ApiResult<ChatPatchedDto> {
        calls += "rename:$id:$title"
        failWith?.let { return it }
        items = items.map { if (it.id == id) it.copy(title = title) else it }.toMutableList()
        return ApiResult.Ok(ChatPatchedDto(id, title))
    }

    override suspend fun pinChat(session: Session, id: String, pinned: Boolean): ApiResult<ChatPatchedDto> {
        calls += "pin:$id:$pinned"
        failWith?.let { return it }
        items = items.map { if (it.id == id) it.copy(pinned = pinned) else it }.toMutableList()
        return ApiResult.Ok(ChatPatchedDto(id, "", pinned))
    }

    override suspend fun deleteChat(session: Session, id: String): ApiResult<Unit> {
        calls += "delete:$id"
        failWith?.let { return it }
        items = items.filter { it.id != id }.toMutableList()
        return ApiResult.Ok(Unit)
    }
}
