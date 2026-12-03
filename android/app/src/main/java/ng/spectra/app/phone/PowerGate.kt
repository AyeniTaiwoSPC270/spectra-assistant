package ng.spectra.app.phone

import ng.spectra.app.data.Power
import ng.spectra.app.data.Preferences

/** Whether Android has given this power what it needs (a permission, or notification access). */
interface Permissions {
    fun has(power: Power): Boolean
}

sealed interface Gate {
    data object Allowed : Gate
    data class Blocked(val why: String) : Gate
}

/**
 * The check in front of every request the server makes of this phone. A power must be switched on
 * by the owner and also permitted by Android; either missing means the phone refuses, whatever
 * she asked for.
 */
class PowerGate(private val prefs: Preferences, private val permissions: Permissions) {
    fun check(power: Power): Gate = when {
        !prefs.powerOn(power) -> Gate.Blocked("switched off")
        !permissions.has(power) -> Gate.Blocked("needs ${power.needs}")
        else -> Gate.Allowed
    }
}
