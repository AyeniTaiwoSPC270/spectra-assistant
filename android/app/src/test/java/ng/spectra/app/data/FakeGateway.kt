package ng.spectra.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow

/** A gateway whose answers are scripted. The last scripted home answer repeats. */
class FakeGateway(
    var pairResult: ApiResult<PairResponse> = ApiResult.Failed(FailureKind.Rejected, "not scripted"),
    private val homeScript: List<ApiResult<HomeResponse>> = emptyList(),
) : SpectraGateway {
    val pairCalls = mutableListOf<Triple<String, String, String>>()
    var homeCalls = 0
        private set
    val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    /** When set, the event stream fails with this as soon as it is collected. */
    var eventsFailure: Throwable? = null

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        pairCalls += Triple(baseUrl, code, deviceName)
        return pairResult
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val answer = homeScript[minOf(homeCalls, homeScript.lastIndex)]
        homeCalls += 1
        return answer
    }

    override fun events(session: Session): Flow<ServerEvent> = flow {
        eventsFailure?.let { throw it }
        emitAll(bus)
    }
}
