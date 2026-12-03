package ng.spectra.app.widget

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.Session
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.link.LinkListener
import ng.spectra.app.data.ServerEvent

/**
 * Reads the two counts the widget shows (one Home read) and hands them on. Called whenever a task or
 * a notice changes, but at most once every 30 seconds, so a busy task cannot make it chatty; a failed
 * read changes nothing, and the widget's own stale rule covers a long silence.
 */
class WidgetRefresher(
    private val gateway: SpectraGateway,
    private val push: (WidgetModel) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var last = 0L

    suspend fun refresh(session: Session, force: Boolean = false) {
        val t = now()
        synchronized(this) {
            if (!force && last != 0L && t - last < MIN_GAP_MS) return
            last = t
        }
        val home = (gateway.home(session) as? ApiResult.Ok)?.value ?: return
        push(WorkWidgetUpdater.model(home.today.needsYou, home.today.running))
    }

    private companion object {
        const val MIN_GAP_MS = 30_000L
    }
}

/** Keeps the widget fresh from the live connection: on every (re)connect, and when a task or notice changes. */
class WidgetLinkListener(private val refresher: WidgetRefresher) : LinkListener {
    override suspend fun onConnected(session: Session) = refresher.refresh(session, force = true)

    override suspend fun onEvent(session: Session, event: ServerEvent) {
        if (event.type == "run" || event.type == "notice") refresher.refresh(session)
    }
}
