package ng.spectra.app

import android.content.Context
import android.os.Build
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.EncryptedTokenStore
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SharedPreferencesStore
import ng.spectra.app.data.SpectraApi
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.data.TokenStore
import ng.spectra.app.data.WorkRepository
import ng.spectra.app.ui.ChatTarget
import ng.spectra.app.ui.UiGraph
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamViewModel
import ng.spectra.app.ui.work.NewTaskViewModel
import ng.spectra.app.ui.work.RunDetailViewModel
import ng.spectra.app.ui.work.WorkViewModel
import okhttp3.OkHttpClient
import java.util.Calendar
import java.util.concurrent.TimeUnit

/** Hand-wired dependencies; the app is small enough not to need a framework. */
class AppGraph(context: Context) : UiGraph {
    private val store: TokenStore = EncryptedTokenStore(context)
    override val sessions = SessionManager(store)

    /** What lives on this phone only: voice mode, which powers are switched on, the last notice seen. */
    val prefs: Preferences = SharedPreferencesStore(context)

    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    /** One implementation of every gateway, so each screen asks for the small interface it needs. */
    val api = SpectraApi(http)
    private val gateway: SpectraGateway = api
    private val homeRepository = HomeRepository(gateway)
    private val chatRepository = ChatRepository(gateway)

    override val pairFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { PairViewModel(gateway, sessions, Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android phone") }
    }
    override val homeFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { HomeViewModel(homeRepository, sessions) { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) } }
    }
    override val newChannelFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { NewChannelViewModel(gateway, sessions) }
    }
    override val teamFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { TeamViewModel(api, sessions) }
    }

    private val workRepository = WorkRepository(api, { session -> api.events(session) })

    override val workFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { WorkViewModel(workRepository, api, sessions) }
    }

    override fun runDetailFactory(id: Long): ViewModelProvider.Factory = viewModelFactory {
        initializer { RunDetailViewModel(api, { session -> api.events(session) }, sessions, id) }
    }

    override val newTaskFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { NewTaskViewModel(api, sessions, prefs) }
    }

    override fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            ChatViewModel(chatRepository, sessions, target.channelId, target.title, target.teammate, canGoBack = target.channelId != "general")
        }
    }
}
