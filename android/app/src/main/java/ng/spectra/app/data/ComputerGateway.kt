package ng.spectra.app.data

interface ComputerGateway {
    suspend fun computer(session: Session): ApiResult<ComputerStateDto>

    /** A 404 (`NO_SHOT`) means she has not used the browser lately. */
    suspend fun screenshot(session: Session): ApiResult<ComputerShot>
    suspend fun control(session: Session): ApiResult<ControlResponse>
    suspend fun release(session: Session): ApiResult<Unit>
    suspend fun teachStart(session: Session): ApiResult<Unit>
    suspend fun teachStop(session: Session, name: String): ApiResult<TeachResult>
}
