package ng.spectra.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class StudyCourseDto(val code: String, val title: String? = null)

@Serializable
data class StudyExamDto(val course: String, val date: String)

/** A lecture slot. `weekday` is 0 for Sunday to 6 for Saturday, as on the server. */
@Serializable
data class StudySlotDto(val course: String? = null, val weekday: Int, val startHour: Int, val endHour: Int)

/** One planned study session; times are epoch milliseconds. */
@Serializable
data class StudySessionDto(val course: String, val start: Long, val end: Long)

@Serializable
data class StudyResponse(
    val courses: List<StudyCourseDto> = emptyList(),
    val exams: List<StudyExamDto> = emptyList(),
    val slots: List<StudySlotDto> = emptyList(),
    val dueCards: Int = 0,
    val plan: List<StudySessionDto> = emptyList(),
)

@Serializable
data class StudyCourseWrite(val code: String, val title: String? = null)

@Serializable
data class StudyExamWrite(val course: String, val date: String)

@Serializable
data class StudySlotWrite(
    val course: String? = null,
    val weekday: Int,
    @SerialName("start_hour") val startHour: Int,
    @SerialName("end_hour") val endHour: Int,
)

@Serializable
data class StudyForgetWrite(val code: String)
