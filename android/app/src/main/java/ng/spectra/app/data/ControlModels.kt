package ng.spectra.app.data

import kotlinx.serialization.Serializable

/** One kind of action and what she does about it: free (act freely), ask (ask first) or handoff. */
@Serializable
data class RuleDto(
    val id: String,
    val label: String,
    val mode: String,
    val locked: Boolean = false,
    val canFree: Boolean = true,
    /** Nothing about this one can be changed (payment), so the app offers no choices for it. */
    val fixed: Boolean = false,
    val note: String? = null,
)

@Serializable
data class RulesResponse(val classes: List<RuleDto> = emptyList(), val scope: String = "")

/** An app she can use and how far she may go in it: read, draft, ask or act. */
@Serializable
data class AppDto(
    val id: String,
    val label: String,
    val connected: Boolean = false,
    val via: String = "builtin",
    val ceiling: String = "act",
    val provider: String? = null,
    val tokenEntry: Boolean = false,
)

@Serializable
data class AppsResponse(val items: List<AppDto> = emptyList())

@Serializable
data class PauseResponse(val paused: Boolean = false, val since: Long? = null, val runsChanged: Int = 0)

@Serializable
data class ResetCounts(
    val memories: Int = 0,
    val lessons: Int = 0,
    val profile: Int = 0,
    val routines: Int = 0,
    val watchers: Int = 0,
    val grants: Int = 0,
    val rules: Int = 0,
    val ceilings: Int = 0,
    val feed: Int = 0,
)

@Serializable
data class ResetPreview(val level: String, val counts: ResetCounts)

@Serializable
data class ResetResult(val level: String, val deleted: ResetCounts)

@Serializable
data class ActivityDto(val id: Long, val ts: Long, val kind: String, val text: String)

@Serializable
data class ActivityResponse(val items: List<ActivityDto> = emptyList(), val hasMore: Boolean = false)

@Serializable
data class RuleWrite(val mode: String)

@Serializable
data class CeilingWrite(val ceiling: String)

@Serializable
data class PauseWrite(val paused: Boolean)

@Serializable
data class ResetWrite(val level: String, val confirm: Boolean)

@Serializable
data class TokenWrite(val token: String)
