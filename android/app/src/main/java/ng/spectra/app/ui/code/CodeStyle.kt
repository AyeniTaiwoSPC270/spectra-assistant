package ng.spectra.app.ui.code

import androidx.compose.ui.graphics.Color
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.theme.SpectraColors

/**
 * How a coding session is told: her face and always a word beside it. A change that was not
 * checked is "unverified" in the attention colour, and is never worded as done or as success.
 */
object CodeStyle {
    fun label(status: String, verifyState: String): String = when (status) {
        "active" -> "Working"
        "done" -> when (verifyState) {
            "verified" -> "Done, checked"
            "unverified" -> "Done, unverified"
            else -> "Finished"
        }
        "paused" -> "Paused"
        "failed" -> "Stuck"
        "cancelled" -> "Stopped"
        else -> status.replaceFirstChar { it.uppercase() }
    }

    fun charState(status: String, verifyState: String): CharState = when (status) {
        "active" -> CharState.Working
        "done" -> if (verifyState == "unverified") CharState.Needs else CharState.Done
        "failed" -> CharState.Oops
        "paused", "cancelled" -> CharState.Asleep
        else -> CharState.Idle
    }

    /** Unverified shares the attention colour with "needs you", so it can never pass for a success. */
    fun tone(status: String, verifyState: String, colors: SpectraColors): Color = when {
        status == "done" && verifyState == "unverified" -> colors.needs
        status == "failed" -> colors.needs
        status == "done" && verifyState == "verified" -> colors.done
        else -> colors.inkSoft
    }

    fun modeLabel(mode: String): String = when (mode) {
        "manual" -> "Ask first"
        "acceptEdits" -> "Edits allowed"
        "plan" -> "Plan only"
        "auto" -> "Auto"
        "dontAsk" -> "Never ask"
        "bypassPermissions" -> "No limits"
        else -> mode
    }

    /** One line for an event in the live log. */
    fun eventLine(kind: String, tool: String?, verdict: String?, resultCode: String?): String {
        val name = tool?.replace('_', ' ')
        return when (kind) {
            "tool_call" -> "${name ?: "step"}${verdict?.let { " ($it)" } ?: ""}"
            "tool_result" -> "${name ?: "step"} ${resultCode ?: "finished"}"
            "approval" -> "${name ?: "step"} ${verdict ?: "asked"}"
            else -> kind.replace('_', ' ')
        }
    }
}
