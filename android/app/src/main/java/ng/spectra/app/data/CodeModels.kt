package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One coding session as a card: what it is working on, in which mode, and how far it got. */
@Serializable
data class CodeSessionDto(
    val id: Long,
    val repo: String,
    val mode: String,
    val status: String,
    /** "verified", "unverified" or "none". It is never worded as success on its own. */
    val verifyState: String = "none",
    val goal: String? = null,
    val origin: String = "cli",
    val costUsd: Double = 0.0,
    val startedAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class RepoDto(
    val name: String,
    val path: String = "",
    val branch: String? = null,
    val dirty: Boolean = false,
    val lastSession: CodeSessionDto? = null,
)

@Serializable
data class CodeEventDto(
    val seq: Long,
    val kind: String,
    val tool: String? = null,
    val verdict: String? = null,
    val resultCode: String? = null,
    val diffStat: String? = null,
    val ts: Long = 0,
)

@Serializable
data class CodeTodoDto(val text: String, val state: String)

@Serializable
data class CodeApprovalDto(
    val id: Long,
    val sessionId: Long = 0,
    val tool: String,
    val label: String? = null,
    val status: String = "pending",
    val createdAt: Long = 0,
    val expiresAt: Long = 0,
)

/** One session in full: the card fields plus its checklist, latest events and anything waiting on him. */
@Serializable
data class CodeSessionDetail(
    val id: Long,
    val repo: String,
    val mode: String,
    val status: String,
    val verifyState: String = "none",
    val goal: String? = null,
    val origin: String = "cli",
    val costUsd: Double = 0.0,
    val startedAt: Long = 0,
    val updatedAt: Long = 0,
    val repoPath: String? = null,
    /** What the session ended by saying, or why it failed. Null while it is still working. */
    val resultText: String? = null,
    val todos: List<CodeTodoDto> = emptyList(),
    val events: List<CodeEventDto> = emptyList(),
    val approvals: List<CodeApprovalDto> = emptyList(),
)

@Serializable
data class CodeDiffDto(
    val diff: String = "",
    val truncated: Boolean = false,
    val files: Int = 0,
    val added: Int = 0,
    val removed: Int = 0,
)

@Serializable
data class ReposResponse(val items: List<RepoDto> = emptyList())

@Serializable
data class CodeSessionsResponse(val items: List<CodeSessionDto> = emptyList())

@Serializable
data class CodeStarted(val sessionId: Long)

@Serializable
data class CodeStartWrite(val repo: String, val goal: String, val mode: String)

@Serializable
data class CodeModeWrite(val mode: String)

@Serializable
data class CodeAllowWrite(val allow: Boolean)
