package ng.spectra.app.link

import ng.spectra.app.data.NoticeDto

enum class NotifyChannel(val id: String, val label: String) {
    Needs("needs", "Needs you"),
    Briefings("briefings", "Briefings"),
    Updates("updates", "Updates"),
}

sealed interface NotifyAction {
    data object GoAhead : NotifyAction
    data object Approve : NotifyAction
    data object Reject : NotifyAction
    data object Open : NotifyAction
}

data class NotifyPlan(
    val channel: NotifyChannel,
    val title: String,
    val text: String,
    val actions: List<NotifyAction>,
    val runId: Long?,
    val noticeId: Long,
)

private const val MAX_TEXT = 240

/**
 * What to do with a notice she sent: whether it is worth a buzz, how loud, and which buttons it
 * carries. Progress and start notices are not (they stay on the timeline); something that needs
 * him always is. At most two buttons, and only buttons that can be answered without more context.
 */
object NotificationPlanner {
    fun plan(notice: NoticeDto): NotifyPlan? {
        val text = notice.text.trim()
        if (text.isEmpty()) return null
        val (channel, title, actions) = when {
            notice.kind == "plan" -> Triple(NotifyChannel.Needs, "Plan ready", listOf(NotifyAction.GoAhead, NotifyAction.Open))
            notice.kind == "run" -> when (notice.event) {
                "approval_required" -> Triple(NotifyChannel.Needs, "Needs you", listOf(NotifyAction.Approve, NotifyAction.Reject))
                "finished" -> Triple(NotifyChannel.Updates, "Done", listOf(NotifyAction.Open))
                "failed" -> Triple(NotifyChannel.Needs, "Stuck", listOf(NotifyAction.Open))
                "budget" -> Triple(NotifyChannel.Needs, "Paused", listOf(NotifyAction.Open))
                "started", "progress" -> return null
                else -> if (notice.urgent) Triple(NotifyChannel.Needs, "Needs you", listOf(NotifyAction.Open)) else return null
            }
            notice.kind == "morning_brief" -> Triple(NotifyChannel.Briefings, "Good morning", listOf(NotifyAction.Open))
            else -> Triple(
                if (notice.urgent) NotifyChannel.Needs else NotifyChannel.Updates,
                notice.kind.replace('_', ' ').replaceFirstChar { it.uppercase() },
                listOf(NotifyAction.Open),
            )
        }
        return NotifyPlan(channel, title, clip(text), actions, notice.runId, notice.id)
    }

    private fun clip(text: String): String {
        val flat = text.replace(Regex("\\s+"), " ")
        return if (flat.length > MAX_TEXT) flat.take(MAX_TEXT - 1).trimEnd() + "…" else flat
    }
}
