package ng.spectra.app.ui

import android.content.Context
import android.content.Intent
import ng.spectra.app.MainActivity

/** A way into the app from outside it: a notification, the widget or the quick tile. Consumed once. */
sealed interface LaunchRequest {
    data object Work : LaunchRequest
    data class Run(val id: Long) : LaunchRequest

    /** Open the chat ready to type or talk. */
    data object Ask : LaunchRequest

    companion object {
        const val EXTRA_OPEN = "open"
        const val EXTRA_RUN = "runId"

        fun from(intent: Intent?): LaunchRequest? = when (intent?.getStringExtra(EXTRA_OPEN)) {
            "run" -> intent.getLongExtra(EXTRA_RUN, 0L).takeIf { it > 0 }?.let(::Run) ?: Work
            "work" -> Work
            "ask" -> Ask
            else -> null
        }

        /** The intent that opens the app on [request]. Single-top, so an app already open receives it as a new intent. */
        fun intentFor(context: Context, request: LaunchRequest): Intent =
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .also { intent ->
                    when (request) {
                        Work -> intent.putExtra(EXTRA_OPEN, "work")
                        is Run -> intent.putExtra(EXTRA_OPEN, "run").putExtra(EXTRA_RUN, request.id)
                        Ask -> intent.putExtra(EXTRA_OPEN, "ask")
                    }
                }
    }
}
