package ng.spectra.app.data

interface RoutinesGateway {
    suspend fun routines(session: Session): ApiResult<RoutinesResponse>

    /** `action` is approve, reject, enable or disable. */
    suspend fun routineAction(session: Session, id: Long, action: String): ApiResult<Unit>

    /** Runs a routine now; the answer is the task it started. */
    suspend fun runRoutine(session: Session, id: Long): ApiResult<Long>
    suspend fun deleteRoutine(session: Session, id: Long): ApiResult<Unit>
}
