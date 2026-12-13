package ng.spectra.app.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class VoiceMode { Tap, Live }

/** Which colours the app wears: follow the phone, or always light, or always dark. */
enum class ThemeMode { System, Light, Dark }

/**
 * What she may reach on this phone. Every power starts OFF; the owner turns each on, and a power
 * that is on still needs its Android permission before the phone will answer for it.
 */
enum class Power(val key: String, val label: String, val needs: String) {
    Calendar("calendar", "Your calendar", "Calendar permission"),
    Contacts("contacts", "Your contacts", "Contacts permission"),
    Notifications("notifications", "Your notifications", "Notification access"),
    Alarms("alarm", "Set alarms", "Nothing extra"),
    Texts("text_draft", "Draft texts", "Nothing extra"),
    /** Off until he starts a control session; payments, passwords and banking apps stay refused whatever he allows. */
    Control("control", "Let her use this phone", "Accessibility access"),
    ;

    companion object {
        /** The server's word for a capability. */
        fun forCapability(capability: String): Power? = entries.firstOrNull { it.key == capability }
    }
}

/** Settings that live on this phone only. */
interface Preferences {
    var voiceMode: VoiceMode // Tap by default: dictation, never hands-free unless chosen
    var speakReplies: Boolean // off by default
    var plansFirst: Boolean // on by default: a new task shows its plan before it starts
    var listenForUpdates: Boolean // on by default: the foreground connection that lets her message first
    var lastNoticeId: Long // the newest notice this phone has dealt with
    var askedForNotifications: Boolean // the permission prompt is shown once, not at every start
    var displayName: String // what the greeting and the drawer call the owner; blank by default
    var personalGreeting: Boolean // on by default: "Good morning, Taiwo" rather than "Good morning"
    var themeMode: ThemeMode // follows the phone by default
    val themeFlow: StateFlow<ThemeMode> // so the screen changes the moment it is chosen
    fun powerOn(power: Power): Boolean
    fun setPower(power: Power, on: Boolean)
}

class InMemoryPreferences : Preferences {
    private val theme = MutableStateFlow(ThemeMode.System)
    override val themeFlow: StateFlow<ThemeMode> = theme.asStateFlow()
    override var themeMode: ThemeMode
        get() = theme.value
        set(value) {
            theme.value = value
        }

    override var displayName = ""
    override var personalGreeting = true
    override var voiceMode = VoiceMode.Tap
    override var speakReplies = false
    override var plansFirst = true
    override var listenForUpdates = true
    override var lastNoticeId = 0L
    override var askedForNotifications = false
    private val on = mutableSetOf<Power>()
    override fun powerOn(power: Power) = power in on
    override fun setPower(power: Power, on: Boolean) {
        if (on) this.on += power else this.on -= power
    }
}

class SharedPreferencesStore(context: Context) : Preferences {
    private val prefs = context.applicationContext.getSharedPreferences("spectra_prefs", Context.MODE_PRIVATE)

    private val theme = MutableStateFlow(
        prefs.getString(THEME, null)?.let { name -> ThemeMode.entries.firstOrNull { it.name == name } } ?: ThemeMode.System,
    )
    override val themeFlow: StateFlow<ThemeMode> = theme.asStateFlow()

    override var themeMode: ThemeMode
        get() = theme.value
        set(value) {
            prefs.edit().putString(THEME, value.name).apply()
            theme.value = value
        }

    override var displayName: String
        get() = prefs.getString(DISPLAY_NAME, "") ?: ""
        set(value) = prefs.edit().putString(DISPLAY_NAME, value.trim().take(40)).apply()

    override var personalGreeting: Boolean
        get() = prefs.getBoolean(PERSONAL_GREETING, true)
        set(value) = prefs.edit().putBoolean(PERSONAL_GREETING, value).apply()

    override var voiceMode: VoiceMode
        get() = prefs.getString(VOICE_MODE, null)?.let { name -> VoiceMode.entries.firstOrNull { it.name == name } } ?: VoiceMode.Tap
        set(value) = prefs.edit().putString(VOICE_MODE, value.name).apply()

    override var speakReplies: Boolean
        get() = prefs.getBoolean(SPEAK, false)
        set(value) = prefs.edit().putBoolean(SPEAK, value).apply()

    override var plansFirst: Boolean
        get() = prefs.getBoolean(PLANS_FIRST, true)
        set(value) = prefs.edit().putBoolean(PLANS_FIRST, value).apply()

    override var listenForUpdates: Boolean
        get() = prefs.getBoolean(LISTEN, true)
        set(value) = prefs.edit().putBoolean(LISTEN, value).apply()

    override var lastNoticeId: Long
        get() = prefs.getLong(LAST_NOTICE, 0L)
        set(value) = prefs.edit().putLong(LAST_NOTICE, value).apply()

    override var askedForNotifications: Boolean
        get() = prefs.getBoolean(ASKED_NOTIFICATIONS, false)
        set(value) = prefs.edit().putBoolean(ASKED_NOTIFICATIONS, value).apply()

    override fun powerOn(power: Power) = prefs.getBoolean("power_${power.key}", false)

    override fun setPower(power: Power, on: Boolean) {
        prefs.edit().putBoolean("power_${power.key}", on).apply()
    }

    private companion object {
        const val DISPLAY_NAME = "display_name"
        const val PERSONAL_GREETING = "personal_greeting"
        const val VOICE_MODE = "voice_mode"
        const val THEME = "theme_mode"
        const val SPEAK = "speak_replies"
        const val PLANS_FIRST = "plans_first"
        const val LISTEN = "listen"
        const val LAST_NOTICE = "last_notice"
        const val ASKED_NOTIFICATIONS = "asked_notifications"
    }
}
