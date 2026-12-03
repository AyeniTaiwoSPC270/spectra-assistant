package ng.spectra.app.data

/** An agent gateway whose answers are scripted; it records what it was asked. */
class FakeAgentGateway(
    var agentResult: ApiResult<AgentResponse> = ApiResult.Ok(AgentResponse()),
) : AgentGateway {
    var writeResult: ApiResult<Unit> = ApiResult.Ok(Unit)
    var agentCalls = 0
        private set
    val personas = mutableListOf<String>()
    val instructionsAdded = mutableListOf<String>()
    val instructionsDropped = mutableListOf<Long>()

    override suspend fun agent(session: Session): ApiResult<AgentResponse> {
        agentCalls += 1
        return agentResult
    }

    override suspend fun savePersona(session: Session, text: String): ApiResult<Unit> {
        personas += text
        return writeResult
    }

    override suspend fun addInstruction(session: Session, text: String): ApiResult<Unit> {
        instructionsAdded += text
        return writeResult
    }

    override suspend fun dropInstruction(session: Session, id: Long): ApiResult<Unit> {
        instructionsDropped += id
        return writeResult
    }
}
