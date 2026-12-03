package ng.spectra.app.data

interface FeedGateway {
    suspend fun feed(session: Session): ApiResult<FeedResponse>
    suspend fun vote(session: Session, id: Long, up: Boolean): ApiResult<Unit>

    /** Starts the idea as a task whose plan he reviews first; the answer is that task's id. */
    suspend fun startIdea(session: Session, id: Long): ApiResult<Long>
    suspend fun dismiss(session: Session, id: Long): ApiResult<Unit>

    /** Asks for new ideas now; the answer is how many were added. */
    suspend fun refresh(session: Session): ApiResult<Int>
    suspend fun setEnabled(session: Session, enabled: Boolean): ApiResult<Unit>
}
