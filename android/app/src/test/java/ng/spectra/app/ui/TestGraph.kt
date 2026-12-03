package ng.spectra.app.ui

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.FakeTeamGateway
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamViewModel

/**
 * The same wiring as the real graph, over fakes. Each later screen adds its own fake here with a
 * default, so a test names only the ones it cares about.
 */
class TestGraph(
    override val sessions: SessionManager,
    private val gateway: FakeGateway = FakeGateway(),
    private val team: FakeTeamGateway = FakeTeamGateway(),
) : UiGraph {
    override val pairFactory: ViewModelProvider.Factory = viewModelFactory { initializer { PairViewModel(gateway, sessions, "Test phone") } }
    override val homeFactory: ViewModelProvider.Factory = viewModelFactory { initializer { HomeViewModel(HomeRepository(gateway), sessions) { 8 } } }
    override val newChannelFactory: ViewModelProvider.Factory = viewModelFactory { initializer { NewChannelViewModel(gateway, sessions) } }
    override val teamFactory: ViewModelProvider.Factory = viewModelFactory { initializer { TeamViewModel(team, sessions) } }

    override fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer { ChatViewModel(ChatRepository(gateway), sessions, target.channelId, target.title, target.teammate, target.channelId != "general") }
    }
}
