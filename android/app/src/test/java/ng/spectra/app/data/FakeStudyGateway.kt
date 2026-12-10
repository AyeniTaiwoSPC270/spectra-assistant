package ng.spectra.app.data

/** A study gateway whose answers are scripted; it keeps what it was asked and behaves like a small server. */
class FakeStudyGateway(var state: StudyResponse = StudyResponse()) : StudyGateway {
    var failure: ApiResult.Failed? = null
    var loads = 0
        private set
    val courses = mutableListOf<Pair<String, String?>>()
    val exams = mutableListOf<Pair<String, String>>()
    val slots = mutableListOf<List<Any?>>()
    val forgotten = mutableListOf<String>()

    override suspend fun study(session: Session): ApiResult<StudyResponse> {
        loads += 1
        return failure ?: ApiResult.Ok(state)
    }

    override suspend fun addCourse(session: Session, code: String, title: String?): ApiResult<Unit> {
        failure?.let { return it }
        courses += code to title
        state = state.copy(courses = state.courses + StudyCourseDto(code.uppercase(), title))
        return ApiResult.Ok(Unit)
    }

    override suspend fun addExam(session: Session, course: String, date: String): ApiResult<Unit> {
        failure?.let { return it }
        exams += course to date
        state = state.copy(exams = state.exams + StudyExamDto(course, date))
        return ApiResult.Ok(Unit)
    }

    override suspend fun addSlot(session: Session, course: String?, weekday: Int, startHour: Int, endHour: Int): ApiResult<Unit> {
        failure?.let { return it }
        slots += listOf(course, weekday, startHour, endHour)
        state = state.copy(slots = state.slots + StudySlotDto(course, weekday, startHour, endHour))
        return ApiResult.Ok(Unit)
    }

    override suspend fun forgetCourse(session: Session, code: String): ApiResult<Unit> {
        failure?.let { return it }
        forgotten += code
        state = state.copy(
            courses = state.courses.filter { it.code != code },
            exams = state.exams.filter { it.course != code },
            slots = state.slots.filter { it.course != code },
        )
        return ApiResult.Ok(Unit)
    }
}
