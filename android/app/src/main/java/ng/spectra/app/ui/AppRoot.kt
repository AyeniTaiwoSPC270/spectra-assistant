package ng.spectra.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.pair.PairScreen
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.theme.Spectra

/** Pair until there is a session, then the three tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(sessions: SessionManager, pairFactory: ViewModelProvider.Factory, homeFactory: ViewModelProvider.Factory) {
    val session by sessions.session.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Spectra.colors.ground)) {
        if (session == null) {
            val vm: PairViewModel = viewModel(factory = pairFactory)
            val state by vm.state.collectAsStateWithLifecycle()
            PairScreen(state, vm::onAddress, vm::onCode, vm::submit)
        } else {
            MainShell(homeFactory)
        }
    }
}

@Composable
private fun MainShell(homeFactory: ViewModelProvider.Factory) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (tab) {
                Tab.Home -> {
                    val vm: HomeViewModel = viewModel(factory = homeFactory)
                    val ui by vm.ui.collectAsStateWithLifecycle()
                    HomeScreen(ui, onRetry = vm::retry)
                }
                Tab.Team -> ComingSoon("Team", "The team room is still being painted.")
                Tab.Chat -> ComingSoon("Chat", "Chat opens in the next update.")
            }
        }
        BottomNav(tab, onSelect = { tab = it })
    }
}

@Composable
private fun ComingSoon(title: String, body: String) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TopBar(title, CharState.Asleep, onAvatar = {})
        EmptyState("Not yet", body)
    }
}
