package ng.spectra.app.data

/** The owner's courses, exams and lectures, entered by hand. Everything here is his, visible and deletable. */
interface StudyGateway {
    suspend fun study(session: Session): ApiResult<StudyResponse>
    suspend fun addCourse(session: Session, code: String, title: String?): ApiResult<Unit>
    suspend fun addExam(session: Session, course: String, date: String): ApiResult<Unit>
    suspend fun addSlot(session: Session, course: String?, weekday: Int, startHour: Int, endHour: Int): ApiResult<Unit>

    /** Removes the course and everything stored under it. */
    suspend fun forgetCourse(session: Session, code: String): ApiResult<Unit>
}
