package ng.spectra.app.link

import ng.spectra.app.data.Preferences
import ng.spectra.app.data.SessionManager

/** Whatever starts or stops the foreground connection; the controller only decides. */
interface LinkSwitch {
    fun apply(on: Boolean)

    /** Ends a running connection without changing the owner's choice, for when this phone is unpaired. */
    fun stopConnection()
}

/**
 * The one place that decides whether the connection that lets her message first should be running:
 * only for a paired phone, only when the owner left it on, and only when notifications are allowed
 * (a connection that could never tell him anything would just be a battery cost).
 */
class LinkController(
    private val sessions: SessionManager,
    private val prefs: Preferences,
    private val notificationsAllowed: () -> Boolean,
    private val start: () -> Unit,
    private val stop: () -> Unit,
) : LinkSwitch {
    fun shouldRun(): Boolean = sessions.session.value != null && prefs.listenForUpdates && notificationsAllowed()

    /** Called whenever the app opens or the phone boots; starting a running service again is harmless. */
    fun ensureRunning() {
        if (shouldRun()) start()
    }

    override fun stopConnection() = stop()

    /** The owner's switch. */
    override fun apply(on: Boolean) {
        prefs.listenForUpdates = on
        if (on) ensureRunning() else stop()
    }
}
