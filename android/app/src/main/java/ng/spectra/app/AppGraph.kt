package ng.spectra.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
import ng.spectra.app.link.LinkController
import ng.spectra.app.link.LinkListener
import ng.spectra.app.link.LinkService
import ng.spectra.app.link.NoticeProcessor
import ng.spectra.app.link.NotificationActionHandler
import ng.spectra.app.link.Notifier
import ng.spectra.app.ui.ChatTarget
import ng.spectra.app.ui.UiGraph
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamViewModel
import ng.spectra.app.ui.work.NewTaskViewModel
import ng.spectra.app.ui.work.RunDetailViewModel
import ng.spectra.app.ui.voice.VoiceInputViewModel
import ng.spectra.app.ui.work.WorkViewModel
import ng.spectra.app.voice.GatewayChatPort
import ng.spectra.app.voice.LiveSource
import ng.spectra.app.voice.MediaSpeaker
import ng.spectra.app.voice.TapRecorder
import ng.spectra.app.voice.VoiceSession
import okhttp3.OkHttpClient
import java.util.Calendar
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Hand-wired dependencies; the app is small enough not to need a framework. */
class AppGraph(context: Context) : UiGraph {
    private val appContext = context.applicationContext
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

    /** The mic button in one chat: tap to dictate, or live conversation in that channel. */
    override fun voiceFactory(channelId: String): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            VoiceInputViewModel(
                prefs,
                api,
                sessions,
                TapRecorder(appContext),
                liveFactory = { scope ->
                    VoiceSession(scope, LiveSource(), api, GatewayChatPort(api, { sessions.session.value }), MediaSpeaker(appContext), { sessions.session.value }, channelId)
                },
            )
        }
    }

    // --- the connection that lets her message first ---

    val notifier = Notifier(appContext)
    val noticeProcessor = NoticeProcessor(api, prefs, notifier)

    /** Taps on a notification's buttons. An ambiguous approve or reject becomes a pointer, never a guess. */
    val notificationActions = NotificationActionHandler(
        sessions,
        api,
        cancel = { notifier.cancel(it) },
        open = { _, notificationId -> notifier.showNeedsChoice(notificationId) },
    )

    /** Whoever wants to hear the live connection (the phone powers, the widget). Called off the main thread. */
    val linkListeners = CopyOnWriteArrayList<LinkListener>()

    val link = LinkController(
        sessions,
        prefs,
        notificationsAllowed = { Build.VERSION.SDK_INT < 33 || appContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED },
        start = {
            try {
                appContext.startForegroundService(Intent(appContext, LinkService::class.java))
            } catch (e: IllegalStateException) {
                // Android will not let a service start from the background just now; the next time the app opens tries again.
            }
        },
        stop = { appContext.stopService(Intent(appContext, LinkService::class.java)) },
    )

    override fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            ChatViewModel(chatRepository, sessions, target.channelId, target.title, target.teammate, canGoBack = target.channelId != "general")
        }
    }
}
