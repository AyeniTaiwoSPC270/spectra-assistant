package ng.spectra.app.ui.me

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.TasteGateway
import ng.spectra.app.data.TasteResponse

sealed interface TasteUi {
    /** Nothing to show: not loaded, the server cannot say, or she has been told nothing yet. */
    data object Hidden : TasteUi
    data class Ready(val taste: TasteResponse) : TasteUi
}

/** What she knows about his taste, read only. It changes when he tells her, never from here. */
class TasteViewModel(
    private val gateway: TasteGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow<TasteUi>(TasteUi.Hidden)
    val ui: StateFlow<TasteUi> = mutable.asStateFlow()

    fun load() {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.taste(session)) {
                is ApiResult.Ok -> {
                    val taste = result.value
                    mutable.value = if (taste.guide == null && taste.picks == 0) TasteUi.Hidden else TasteUi.Ready(taste)
                }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    if (mutable.value !is TasteUi.Ready) mutable.value = TasteUi.Hidden
                }
            }
        }
    }
}
