package ng.spectra.app.data

/** A computer gateway whose answers are scripted; it records what it was asked. */
class FakeComputerGateway(
    var stateResult: ApiResult<ComputerStateDto> = ApiResult.Ok(ComputerStateDto()),
) : ComputerGateway {
    var shotResult: ApiResult<ComputerShot> = ApiResult.Failed(FailureKind.Rejected, "She isn't using the browser right now.", "NO_SHOT")
    var controlResult: ApiResult<ControlResponse> = ApiResult.Ok(ControlResponse("http://100.98.84.88:6080/vnc.html", true, "She can't see what you type here."))
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var teachStopResult: ApiResult<TeachResult> = ApiResult.Ok(TeachResult(1, 3))
    var stateCalls = 0
        private set
    var shotCalls = 0
        private set
    var controls = 0
        private set
    var releases = 0
        private set
    var teachStarts = 0
        private set
    val teachStops = mutableListOf<String>()

    override suspend fun computer(session: Session): ApiResult<ComputerStateDto> {
        stateCalls += 1
        return stateResult
    }

    override suspend fun screenshot(session: Session): ApiResult<ComputerShot> {
        shotCalls += 1
        return shotResult
    }

    override suspend fun control(session: Session): ApiResult<ControlResponse> {
        controls += 1
        return controlResult
    }

    override suspend fun release(session: Session): ApiResult<Unit> {
        releases += 1
        return writeResult
    }

    override suspend fun teachStart(session: Session): ApiResult<Unit> {
        teachStarts += 1
        return writeResult
    }

    override suspend fun teachStop(session: Session, name: String): ApiResult<TeachResult> {
        teachStops += name
        return teachStopResult
    }
}
