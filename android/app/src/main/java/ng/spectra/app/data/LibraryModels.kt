package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One thing in the Library: what she made or what he sent, with a line about what is in it. */
@Serializable
data class LibraryItemDto(
    val id: Long,
    val kind: String,
    val name: String,
    val mime: String,
    val size: Long = 0,
    val source: String,
    val channel: String = "general",
    val summary: String = "",
    val fileId: String,
    val createdAt: Long = 0,
)

@Serializable
data class LibraryCounts(val all: Int = 0, val image: Int = 0, val document: Int = 0, val other: Int = 0)

@Serializable
data class LibraryResponse(
    val items: List<LibraryItemDto> = emptyList(),
    val hasMore: Boolean = false,
    val counts: LibraryCounts = LibraryCounts(),
)
