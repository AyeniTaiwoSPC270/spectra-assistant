package ng.spectra.app.ui.library

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.LibraryCounts
import ng.spectra.app.data.LibraryGateway
import ng.spectra.app.data.LibraryItemDto
import ng.spectra.app.data.SessionManager

enum class LibraryFilter(val kind: String?, val label: String) {
    All(null, "All"),
    Images("image", "Pictures"),
    Documents("document", "Documents"),
    Other("other", "Other"),
}

sealed interface LibraryUi {
    data object Loading : LibraryUi
    data class Unreachable(val message: String) : LibraryUi
    data class Ready(
        val items: List<LibraryItemDto>,
        val filter: LibraryFilter,
        val counts: LibraryCounts,
        val hasMore: Boolean,
        val busy: Boolean = false,
        val error: String? = null,
        /** The item whose actions are showing. */
        val selected: Long? = null,
        val confirmDelete: LibraryItemDto? = null,
    ) : LibraryUi
}

/** The most pictures kept in memory at once. */
const val THUMBNAILS_KEPT = 24

/**
 * What she made and what he sent, kept until he deletes it. Only a picture's own bytes are ever fetched
 * for the list, and only for the rows that are drawn, a few at a time and remembered briefly.
 */
class LibraryViewModel(
    private val gateway: LibraryGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<LibraryUi>(LibraryUi.Loading)
    val ui: StateFlow<LibraryUi> = mutable.asStateFlow()

    // Least recently used first; access order keeps the picture he is looking at.
    private val thumbnails = object : LinkedHashMap<String, ByteArray>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>?) = size > THUMBNAILS_KEPT
    }

    fun load() = fetch(LibraryFilter.All, showLoading = mutable.value !is LibraryUi.Ready)

    fun retry() = fetch((mutable.value as? LibraryUi.Ready)?.filter ?: LibraryFilter.All, showLoading = true)

    fun setFilter(filter: LibraryFilter) {
        val current = mutable.value as? LibraryUi.Ready
        if (current?.filter == filter) return
        fetch(filter, showLoading = false)
    }

    private fun fetch(filter: LibraryFilter, showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = LibraryUi.Loading
        viewModelScope.launch {
            when (val result = gateway.library(session, filter.kind, null)) {
                is ApiResult.Ok -> mutable.value = LibraryUi.Ready(result.value.items, filter, result.value.counts, result.value.hasMore)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = mutable.value
        mutable.value = if (current is LibraryUi.Ready) current.copy(busy = false, error = result.message) else LibraryUi.Unreachable(result.message)
    }

    private fun ready(): LibraryUi.Ready? = mutable.value as? LibraryUi.Ready

    fun loadMore() {
        val current = ready() ?: return
        if (!current.hasMore || current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.library(session, current.filter.kind, current.items.lastOrNull()?.id)) {
                is ApiResult.Ok -> ready()?.let { now ->
                    mutable.value = now.copy(busy = false, items = now.items + result.value.items, hasMore = result.value.hasMore, counts = result.value.counts)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun select(id: Long?) {
        val current = ready() ?: return
        mutable.value = current.copy(selected = if (current.selected == id) null else id, confirmDelete = null)
    }

    fun askDelete(item: LibraryItemDto) {
        val current = ready() ?: return
        if (!current.busy) mutable.value = current.copy(confirmDelete = item, error = null)
    }

    fun cancelDelete() {
        val current = ready() ?: return
        mutable.value = current.copy(confirmDelete = null)
    }

    fun confirmDelete() {
        val current = ready() ?: return
        val item = current.confirmDelete ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = gateway.deleteItem(session, item.id)) {
                is ApiResult.Ok -> {
                    thumbnails.remove(item.fileId)
                    // The counts changed too, so read the first page again.
                    fetch(current.filter, showLoading = false)
                }
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    /** A picture's bytes for its thumbnail, or null for anything that is not a picture or cannot be fetched. */
    suspend fun thumbnail(item: LibraryItemDto): ByteArray? {
        if (item.kind != "image") return null
        thumbnails[item.fileId]?.let { return it }
        val session = sessions.session.value ?: return null
        return when (val result = gateway.fileBytes(session, item.fileId)) {
            is ApiResult.Ok -> result.value.also { thumbnails[item.fileId] = it }
            is ApiResult.Failed -> null
        }
    }

    fun dismissError() {
        val current = ready() ?: return
        mutable.value = current.copy(error = null)
    }
}
