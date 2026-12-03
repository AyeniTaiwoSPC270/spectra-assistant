package ng.spectra.app.data

interface AgentGateway {
    suspend fun agent(session: Session): ApiResult<AgentResponse>
    suspend fun savePersona(session: Session, text: String): ApiResult<Unit>
    suspend fun addInstruction(session: Session, text: String): ApiResult<Unit>
    suspend fun dropInstruction(session: Session, id: Long): ApiResult<Unit>
}
