package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class RoutineStepDto(val title: String, val instruction: String)

@Serializable
data class RoutineTriggerDto(val label: String)

@Serializable
data class RoutineRunDto(val id: Long, val state: String, val at: Long = 0)

/** A saved method. `status` is pending (waiting for his yes), active or disabled (paused). */
@Serializable
data class RoutineDto(
    val id: Long,
    val name: String,
    val phrase: String? = null,
    val trigger: RoutineTriggerDto? = null,
    val status: String,
    val autonomy: String = "act_with_approval",
    val steps: List<RoutineStepDto> = emptyList(),
    val runCount: Int = 0,
    val successCount: Int = 0,
    val failureCount: Int = 0,
    val lastRun: RoutineRunDto? = null,
)

@Serializable
data class RoutinesResponse(val items: List<RoutineDto> = emptyList())

@Serializable
data class RoutineStarted(val runId: Long)
