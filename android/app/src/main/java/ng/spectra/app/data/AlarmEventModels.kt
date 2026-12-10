package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** What the phone tells the server about an alarm he marked "must wake me": it rang, or he dismissed or snoozed it. */
@Serializable
data class AlarmEventWrite(
    val alarmId: Long,
    val event: String,
    val label: String? = null,
    val ringAt: Long? = null,
    val escalate: Boolean? = null,
)

interface AlarmEventGateway {
    suspend fun alarmEvent(session: Session, write: AlarmEventWrite): ApiResult<Unit>
}
