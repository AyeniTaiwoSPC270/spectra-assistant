package ng.spectra.app

import android.content.Context
import android.os.Build
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.EncryptedTokenStore
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraApi
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.data.TokenStore
import ng.spectra.app.ui.ChatTarget
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairViewModel
import okhttp3.OkHttpClient
import java.util.Calendar
import java.util.concurrent.TimeUnit

/** Hand-wired dependencies; the app is small enough not to need a framework. */
class AppGraph(context: Context) {
    private val store: TokenStore = EncryptedTokenStore(context)
    val sessions = SessionManager(store)

    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val gateway: SpectraGateway = SpectraApi(http)
    private val homeRepository = HomeRepository(gateway)
    private val chatRepository = ChatRepository(gateway)

    val pairFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { PairViewModel(gateway, sessions, Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android phone") }
    }
    val homeFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { HomeViewModel(homeRepository, sessions) { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) } }
    }
    val newChannelFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { NewChannelViewModel(gateway, sessions) }
    }

    fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            ChatViewModel(chatRepository, sessions, target.channelId, target.title, target.teammate, canGoBack = target.channelId != "general")
        }
    }
}
