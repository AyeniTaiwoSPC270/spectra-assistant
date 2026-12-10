package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import ng.spectra.app.data.Power
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.ThemeMode
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.link.LinkSwitch
import ng.spectra.app.phone.Permissions
import ng.spectra.app.phone.PhoneActivityLog

/** Something only the screen can do, because it needs an Activity: ask Android for a permission, or send him to a settings page. */
sealed interface Need {
    data class Permission(val power: Power) : Need
    data object ListenerAccess : Need
    data object AccessibilityAccess : Need
}

/**
 * The Me tab: how she talks and listens, whether she may message first, which parts of this phone
 * she may reach, and unpairing. Every setting is written straight to the phone's preferences, and
 * the state is read back from them, so what is on screen is what is stored.
 */
class MeViewModel(
    private val prefs: Preferences,
    private val sessions: SessionManager,
    private val permissions: Permissions,
    private val log: PhoneActivityLog,
    private val link: LinkSwitch,
    private val notificationsAllowed: () -> Boolean,
) : ViewModel() {
    data class PowerRow(val power: Power, val on: Boolean, val status: String, val blocked: Boolean)

    data class State(
        val voiceMode: VoiceMode,
        val theme: ThemeMode = ThemeMode.System,
        val speakReplies: Boolean,
        val plansFirst: Boolean,
        val listen: Boolean,
        val notificationsAllowed: Boolean,
        val powers: List<PowerRow>,
        val recent: List<PhoneActivityLog.Entry>,
        val deviceName: String,
        val server: String,
        val confirmUnpair: Boolean = false,
    )

    private val mutable = MutableStateFlow(read(confirmUnpair = false))
    val state: StateFlow<State> = mutable.asStateFlow()

    private val asks = MutableSharedFlow<Need>(extraBufferCapacity = 4)
    val needs: SharedFlow<Need> = asks.asSharedFlow()

    private fun read(confirmUnpair: Boolean): State {
        val session = sessions.session.value
        return State(
            voiceMode = prefs.voiceMode,
            theme = prefs.themeMode,
            speakReplies = prefs.speakReplies,
            plansFirst = prefs.plansFirst,
            listen = prefs.listenForUpdates,
            notificationsAllowed = notificationsAllowed(),
            powers = Power.entries.map { power ->
                val on = prefs.powerOn(power)
                val allowed = permissions.has(power)
                PowerRow(power, on, status = if (!on) "Off" else if (allowed) "On" else "On, needs ${power.needs}", blocked = on && !allowed)
            },
            recent = log.entries(),
            deviceName = session?.deviceName.orEmpty(),
            server = session?.baseUrl.orEmpty(),
            confirmUnpair = confirmUnpair,
        )
    }

    /** Reads everything again: after he comes back from a settings screen, or when the tab opens. */
    fun refresh() {
        mutable.value = read(mutable.value.confirmUnpair)
    }

    fun setTheme(mode: ThemeMode) {
        prefs.themeMode = mode
        refresh()
    }

    fun setVoiceMode(mode: VoiceMode) {
        prefs.voiceMode = mode
        refresh()
    }

    fun setSpeakReplies(on: Boolean) {
        prefs.speakReplies = on
        refresh()
    }

    fun setPlansFirst(on: Boolean) {
        prefs.plansFirst = on
        refresh()
    }

    /** Also starts or stops the connection that lets her message him first. */
    fun setListen(on: Boolean) {
        prefs.listenForUpdates = on
        link.apply(on)
        refresh()
    }

    /** A power that is switched on without what it needs is still recorded as on, and the screen is asked to get what is missing. */
    fun setPower(power: Power, on: Boolean) {
        prefs.setPower(power, on)
        refresh()
        if (on) fix(power)
    }

    /** The "Fix" button: ask again for whatever a switched-on power is missing. */
    fun fix(power: Power) {
        if (permissions.has(power)) return
        asks.tryEmit(
            when (power) {
                Power.Notifications -> Need.ListenerAccess
                Power.Control -> Need.AccessibilityAccess
                else -> Need.Permission(power)
            },
        )
    }

    fun clearLog() {
        log.clear()
        refresh()
    }

    fun askUnpair() = mutable.update { it.copy(confirmUnpair = true) }

    fun cancelUnpair() = mutable.update { it.copy(confirmUnpair = false) }

    /**
     * Forgets the pairing on this phone: stops the connection, switches every power off (so a later
     * pairing starts as a new phone would), clears what she asked of it, and drops the token.
     */
    fun confirmUnpair() {
        link.stopConnection()
        Power.entries.forEach { prefs.setPower(it, false) }
        log.clear()
        sessions.clear()
        refresh()
    }
}
