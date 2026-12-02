package ng.spectra.app.ui

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind

/** Everything she says, as plain functions so the voice can be tested and tuned in one place. Spec section 10. */
object Lines {
    const val PAIR_INTRO = "In your chat with me, type /pair. It gives you a code that works once."

    fun pairError(failure: ApiResult.Failed): String = when (failure.kind) {
        FailureKind.Unreachable -> "I cannot reach that address. Is your phone on Tailscale, and is the address right?"
        FailureKind.Rejected -> failure.message.ifBlank { "That code is wrong or has expired. Type /pair for a new one." }
        FailureKind.Locked -> "Pairing is locked for a few minutes after too many wrong codes."
        FailureKind.Server -> "The server had a problem. Try again in a minute."
        FailureKind.Malformed -> "Something answered, but it does not look like Spectra. Check the address."
        FailureKind.Unauthorized -> "The server did not accept that."
    }

    fun unreachable(@Suppress("UNUSED_PARAMETER") kind: FailureKind): String =
        "I cannot reach home. I will keep trying and tell you when I do."

    /** The line in the speech bubble on Home. Server-reported quiet hours win over everything else. */
    fun greeting(needsYou: Int, running: Int, hour: Int, asleep: Boolean): String {
        if (asleep) return "Shh. I will only wake you if it really matters."
        val hello = when {
            hour < 12 -> "Morning."
            hour < 18 -> "Afternoon."
            else -> "Evening."
        }
        return when {
            needsYou > 0 -> {
                val need = if (needsYou == 1) "Just one thing needs you." else "$needsYou things need you."
                if (hour < 12) "$hello You slept, I worked. $need" else "$hello $need"
            }
            running > 0 -> "$hello Busy, in a good way. ${if (running == 1) "One job" else "$running jobs"} running."
            else -> "All quiet. I tidied while you were out. Go be a person."
        }
    }
}
