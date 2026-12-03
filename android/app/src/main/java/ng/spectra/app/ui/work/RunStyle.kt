package ng.spectra.app.ui.work

import ng.spectra.app.ui.characters.CharState

/** How a task's state is told: her face, and always a word beside it, so colour is never the only signal. */
object RunStyle {
    fun charState(state: String, waitingForPlan: Boolean = false): CharState = when {
        waitingForPlan -> CharState.Needs
        state == "waiting_approval" -> CharState.Needs
        state == "running" || state == "queued" -> CharState.Working
        state == "done" -> CharState.Done
        state == "failed" -> CharState.Oops
        state == "paused" || state == "cancelled" -> CharState.Asleep
        else -> CharState.Idle
    }

    fun label(state: String, waitingForPlan: Boolean = false): String = when {
        waitingForPlan -> "Plan ready"
        state == "waiting_approval" -> "Needs you"
        state == "running" -> "Working"
        state == "queued" -> "Starting"
        state == "paused" -> "Paused"
        state == "done" -> "Done"
        state == "failed" -> "Stuck"
        state == "cancelled" -> "Stopped"
        else -> state.replaceFirstChar { it.uppercase() }
    }
}
