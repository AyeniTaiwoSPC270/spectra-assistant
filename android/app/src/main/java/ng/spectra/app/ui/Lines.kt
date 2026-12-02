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
}
