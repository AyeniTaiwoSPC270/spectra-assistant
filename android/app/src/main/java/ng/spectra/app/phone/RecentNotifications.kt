package ng.spectra.app.phone

/** A notification as the listener saw it, before the skip rules. */
data class Posted(
    val packageName: String,
    val app: String,
    val title: String,
    val text: String,
    val ts: Long,
    val ongoing: Boolean = false,
    val groupSummary: Boolean = false,
    val transport: Boolean = false,
    val secret: Boolean = false,
)

data class Seen(val app: String, val title: String, val text: String, val ts: Long)

/**
 * The last notifications this phone showed, kept in memory only: nothing is written to disk and it
 * is gone when the app is. Her own, ongoing ones (a download, a call), group headings, media
 * controls and anything the app marked secret are never kept. She can only read this while the
 * owner has switched the notifications power on.
 */
class RecentNotifications(private val ownPackage: String = "ng.spectra.app", private val capacity: Int = 50) {
    private val items = ArrayDeque<Seen>()

    @Synchronized
    fun offer(posted: Posted) {
        if (posted.packageName == ownPackage || posted.ongoing || posted.groupSummary || posted.transport || posted.secret) return
        if (posted.title.isBlank() && posted.text.isBlank()) return
        items.addFirst(Seen(posted.app, posted.title, posted.text, posted.ts))
        while (items.size > capacity) items.removeLast()
    }

    /** Newest first. */
    @Synchronized
    fun recent(): List<Seen> = items.toList()
}
