package ng.spectra.app.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager

@OptIn(ExperimentalCoroutinesApi::class)
class HomeViewModel(
    private val repository: HomeRepository,
    private val sessions: SessionManager,
    private val hour: () -> Int,
) : ViewModel() {
    private val attempt = MutableStateFlow(0)

    val ui: StateFlow<HomeUi> = sessions.session
        .filterNotNull()
        .flatMapLatest { session -> attempt.flatMapLatest { repository.observe(session) } }
        .onEach { if (it is HomeLoad.SignedOut) sessions.clear() }
        .map { HomeMapper.toUi(it, hour()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), HomeUi.Loading)

    /** The "Try again" button: start the whole observation over. */
    fun retry() {
        attempt.value += 1
    }
}
