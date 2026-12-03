package ng.spectra.app.link

import kotlinx.serialization.json.Json
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.NoticeDto
import ng.spectra.app.data.NoticeGateway
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session

interface NoticeSink {
    fun show(plan: NotifyPlan)
}

/**
 * Turns the notices she sends into notifications, each exactly once. A notice arrives live over the
 * event stream, or is caught up from the feed after the phone was asleep or offline; the same one
 * arriving both ways is shown once, because the newest id dealt with is kept on the phone.
 */
class NoticeProcessor(
    private val gateway: NoticeGateway,
    private val prefs: Preferences,
    private val sink: NoticeSink,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    /** Reads what came after the last notice dealt with. False when the server no longer accepts this phone. */
    suspend fun catchUp(session: Session): Boolean {
        if (prefs.lastNoticeId == 0L) {
            // A freshly paired phone starts from now: replaying history would buzz it forty times.
            return when (val result = gateway.notices(session, 0)) {
                is ApiResult.Ok -> {
                    prefs.lastNoticeId = result.value.latestId
                    true
                }
                is ApiResult.Failed -> result.kind != FailureKind.Unauthorized
            }
        }
        while (true) {
            val before = prefs.lastNoticeId
            when (val result = gateway.notices(session, before)) {
                is ApiResult.Ok -> {
                    if (result.value.items.isEmpty()) return true
                    result.value.items.forEach(::handle)
                    // A page that moved nothing would loop for ever; stop and try again next time.
                    if (prefs.lastNoticeId == before) return true
                }
                is ApiResult.Failed -> return result.kind != FailureKind.Unauthorized
            }
        }
    }

    fun onEvent(event: ServerEvent) {
        if (event.type != "notice") return
        val notice = runCatching { json.decodeFromString(NoticeDto.serializer(), event.data) }.getOrNull() ?: return
        handle(notice)
    }

    private fun handle(notice: NoticeDto) {
        if (notice.id <= prefs.lastNoticeId) return
        // Remembered even when the planner says it is not worth a buzz, so it is never looked at again.
        prefs.lastNoticeId = notice.id
        NotificationPlanner.plan(notice)?.let(sink::show)
    }
}
