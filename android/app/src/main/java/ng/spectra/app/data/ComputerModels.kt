package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class BrowserState(val running: Boolean = false)

@Serializable
data class DesktopState(val running: Boolean = false, val url: String? = null, val reachable: Boolean = false)

@Serializable
data class TeachingState(val active: Boolean = false, val steps: Int = 0)

@Serializable
data class ComputerStateDto(
    val browser: BrowserState = BrowserState(),
    val desktop: DesktopState = DesktopState(),
    val teaching: TeachingState = TeachingState(),
)

/** Where to open the screen she lends him, whether a phone can reach it, and the words to show. */
@Serializable
data class ControlResponse(val url: String, val reachable: Boolean = false, val note: String = "")

@Serializable
data class TeachResult(val routineId: Long, val steps: Int = 0)

@Serializable
data class TeachStop(val name: String)

/** A still of her browser and how many seconds old it is. */
class ComputerShot(val bytes: ByteArray, val ageSeconds: Int)
