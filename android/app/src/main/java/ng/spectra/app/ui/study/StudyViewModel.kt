package ng.spectra.app.ui.study

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.StudyGateway
import ng.spectra.app.data.StudyResponse

sealed interface StudyUi {
    data object Loading : StudyUi
    data class Unreachable(val message: String) : StudyUi
    data class Ready(
        val data: StudyResponse,
        val busy: Boolean = false,
        val error: String? = null,
        /** The course waiting for his yes to be forgotten, with everything under it. */
        val confirmForget: String? = null,
    ) : StudyUi
}

/**
 * His courses, exam dates and lectures, entered by hand. Everything is his: visible, editable by adding or
 * forgetting, and removed along with its course. Checks the obvious mistakes before anything is sent.
 */
class StudyViewModel(
    private val gateway: StudyGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<StudyUi>(StudyUi.Loading)
    val ui: StateFlow<StudyUi> = mutable.asStateFlow()

    fun load() = fetch(showLoading = mutable.value !is StudyUi.Ready)

    fun retry() = fetch(showLoading = true)

    private fun ready(): StudyUi.Ready? = mutable.value as? StudyUi.Ready

    private fun fetch(showLoading: Boolean) {
        val session = sessions.session.value ?: return
        if (showLoading) mutable.value = StudyUi.Loading
        viewModelScope.launch {
            when (val result = gateway.study(session)) {
                is ApiResult.Ok -> mutable.value = StudyUi.Ready(result.value)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    private fun failed(result: ApiResult.Failed) {
        if (result.kind == FailureKind.Unauthorized) sessions.clear()
        val current = ready()
        mutable.value = if (current != null) current.copy(busy = false, error = result.message) else StudyUi.Unreachable(result.message)
    }

    private fun write(call: suspend (ng.spectra.app.data.Session) -> ApiResult<Unit>) {
        val current = ready() ?: return
        if (current.busy) return
        val session = sessions.session.value ?: return
        mutable.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            when (val result = call(session)) {
                is ApiResult.Ok -> fetch(showLoading = false)
                is ApiResult.Failed -> failed(result)
            }
        }
    }

    fun addCourse(code: String, title: String) {
        if (code.isBlank()) return refuse("Give the course code, like MTH 301.")
        write { gateway.addCourse(it, code.trim(), title.trim().ifBlank { null }) }
    }

    fun addExam(course: String, date: String) {
        if (course.isBlank() || date.isBlank()) return refuse("Choose the course and give the exam date as YYYY-MM-DD.")
        write { gateway.addExam(it, course, date.trim()) }
    }

    fun addSlot(course: String?, weekday: Int, startHour: Int, endHour: Int) {
        if (weekday !in 0..6 || startHour < 0 || endHour > 24 || startHour >= endHour) return refuse("That lecture time does not make sense.")
        write { gateway.addSlot(it, course, weekday, startHour, endHour) }
    }

    private fun refuse(message: String) {
        ready()?.let { mutable.value = it.copy(error = message) }
    }

    fun askForget(code: String) {
        ready()?.let { mutable.value = it.copy(confirmForget = code, error = null) }
    }

    fun cancelForget() {
        ready()?.let { mutable.value = it.copy(confirmForget = null) }
    }

    fun confirmForget() {
        val code = ready()?.confirmForget ?: return
        write { gateway.forgetCourse(it, code) }
    }

    fun dismiss() {
        ready()?.let { mutable.value = it.copy(error = null) }
    }
}
