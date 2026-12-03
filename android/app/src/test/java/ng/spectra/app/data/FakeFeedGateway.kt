package ng.spectra.app.data

/** A feed gateway whose answers are scripted; it records what it was asked. */
class FakeFeedGateway(
    var feedResult: ApiResult<FeedResponse> = ApiResult.Ok(FeedResponse()),
) : FeedGateway {
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var startResult: ApiResult<Long> = ApiResult.Ok(1L)
    var refreshResult: ApiResult<Int> = ApiResult.Ok(0)
    var feedCalls = 0
        private set
    val votes = mutableListOf<Pair<Long, Boolean>>()
    val started = mutableListOf<Long>()
    val dismissed = mutableListOf<Long>()
    var refreshes = 0
        private set
    val switched = mutableListOf<Boolean>()

    override suspend fun feed(session: Session): ApiResult<FeedResponse> {
        feedCalls += 1
        return feedResult
    }

    override suspend fun vote(session: Session, id: Long, up: Boolean): ApiResult<Unit> {
        votes += id to up
        return writeResult
    }

    override suspend fun startIdea(session: Session, id: Long): ApiResult<Long> {
        started += id
        return startResult
    }

    override suspend fun dismiss(session: Session, id: Long): ApiResult<Unit> {
        dismissed += id
        return writeResult
    }

    override suspend fun refresh(session: Session): ApiResult<Int> {
        refreshes += 1
        return refreshResult
    }

    override suspend fun setEnabled(session: Session, enabled: Boolean): ApiResult<Unit> {
        switched += enabled
        return writeResult
    }
}
