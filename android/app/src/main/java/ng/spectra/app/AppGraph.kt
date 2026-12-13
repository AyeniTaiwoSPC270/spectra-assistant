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
import ng.spectra.app.data.Power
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
import ng.spectra.app.alarm.AlarmScheduler
import ng.spectra.app.alarm.AlarmStore
import ng.spectra.app.alarm.PrefsAlarmStore
import ng.spectra.app.control.ControlHub
import ng.spectra.app.control.Outcome
import ng.spectra.app.control.StepResult
import ng.spectra.app.phone.ControlHandler
import ng.spectra.app.phone.NativeAlarmHandler
import ng.spectra.app.phone.AndroidPermissions
import ng.spectra.app.phone.AndroidScreenOpener
import ng.spectra.app.phone.CalendarContentRows
import ng.spectra.app.phone.CalendarHandler
import ng.spectra.app.phone.ContactsContentRows
import ng.spectra.app.phone.ContactsHandler
import ng.spectra.app.phone.ForegroundTracker
import ng.spectra.app.phone.NotificationsHandler
import ng.spectra.app.phone.Permissions
import ng.spectra.app.phone.PhoneActivityLog
import ng.spectra.app.phone.PhoneLinkListener
import ng.spectra.app.phone.PhoneNode
import ng.spectra.app.phone.PowerGate
import ng.spectra.app.phone.RecentNotifications
import ng.spectra.app.phone.TextHandler
import ng.spectra.app.ui.ChatTarget
import ng.spectra.app.ui.UiGraph
import ng.spectra.app.ui.agent.AgentViewModel
import ng.spectra.app.ui.apps.AppsViewModel
import ng.spectra.app.data.AndroidAttachmentReader
import ng.spectra.app.ui.chat.AttachViewModel
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.feed.FeedViewModel
import ng.spectra.app.ui.code.CodeListViewModel
import ng.spectra.app.ui.code.CodeSessionViewModel
import ng.spectra.app.ui.computer.ComputerViewModel
import ng.spectra.app.ui.library.LibraryViewModel
import ng.spectra.app.ui.routines.RoutinesViewModel
import ng.spectra.app.ui.study.StudyViewModel
import ng.spectra.app.ui.control.ActivityViewModel
import ng.spectra.app.ui.control.ControlViewModel
import ng.spectra.app.ui.control.PauseViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.me.BriefViewModel
import ng.spectra.app.ui.me.MeViewModel
import ng.spectra.app.ui.me.MemoryViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamViewModel
import ng.spectra.app.ui.work.NewTaskViewModel
import ng.spectra.app.ui.work.RunDetailViewModel
import ng.spectra.app.ui.voice.VoiceInputViewModel
import ng.spectra.app.ui.work.WorkViewModel
import ng.spectra.app.voice.GatewayChatPort
import ng.spectra.app.widget.WidgetLinkListener
import ng.spectra.app.widget.WidgetRefresher
import ng.spectra.app.widget.WorkWidgetUpdater
import ng.spectra.app.voice.LiveSource
import ng.spectra.app.voice.MediaSpeaker
import ng.spectra.app.voice.TapRecorder
import ng.spectra.app.voice.VoiceSession
import okhttp3.OkHttpClient
import java.time.ZoneId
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
    private val modelPickStore = ng.spectra.app.data.ModelPickStore()
    private val chatRepository = ChatRepository(gateway, pick = modelPickStore::sendPick)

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

    /** Something attached to a message in one chat: a picture, a file or a voice note. */
    override fun attachFactory(channelId: String): ViewModelProvider.Factory = viewModelFactory {
        initializer { AttachViewModel(AndroidAttachmentReader(appContext), api, sessions, channelId, TapRecorder(appContext)) }
    }

    /** The mic button in one chat: tap to dictate, or live conversation in that channel. */
    override fun voiceFactory(channelId: String): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            VoiceInputViewModel(
                prefs,
                api,
                sessions,
                TapRecorder(appContext),
                MediaSpeaker(appContext),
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

    // --- what she can reach on this phone ---

    val permissions: Permissions = AndroidPermissions(appContext)
    val phoneLog = PhoneActivityLog(appContext.getSharedPreferences("spectra_phone_log", Context.MODE_PRIVATE))
    val recentNotifications = RecentNotifications()
    val foreground = ForegroundTracker()
    private val screens = AndroidScreenOpener(appContext, { foreground.isForeground }, notifier)
    val alarmStore: AlarmStore = PrefsAlarmStore(appContext)
    val alarmScheduler = AlarmScheduler(appContext)
    val alarmReporter = ng.spectra.app.alarm.AlarmReporter(api, sessions)
    val powerGate = PowerGate(prefs, permissions)
    val phoneNode = PhoneNode(
        api,
        powerGate,
        mapOf(
            Power.Calendar to CalendarHandler(CalendarContentRows(appContext), ZoneId.systemDefault(), System::currentTimeMillis),
            Power.Contacts to ContactsHandler(ContactsContentRows(appContext)),
            Power.Notifications to NotificationsHandler(recentNotifications),
            Power.Alarms to NativeAlarmHandler(alarmStore, alarmScheduler),
            Power.Texts to TextHandler(screens),
            Power.Control to ControlHandler(
                start = { ControlHub.start(appContext) },
                stop = { ControlHub.stop(appContext) },
                run = { step, text ->
                    ControlHub.service?.perform(step, text)
                        ?: StepResult(Outcome.SessionOff, "Accessibility access is not switched on for Spectra.")
                },
                isOn = { ControlHub.session.active },
            ),
        ),
        phoneLog,
    )

    /** Keeps the home-screen widget's two counts fresh from the live connection. */
    private val widgetRefresher = WidgetRefresher(api, { WorkWidgetUpdater.push(appContext, it) })

    init {
        linkListeners.add(PhoneLinkListener(phoneNode))
        linkListeners.add(WidgetLinkListener(widgetRefresher))
    }

    private fun notificationsAllowed() =
        Build.VERSION.SDK_INT < 33 || appContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    val link = LinkController(
        sessions,
        prefs,
        notificationsAllowed = ::notificationsAllowed,
        start = {
            try {
                appContext.startForegroundService(Intent(appContext, LinkService::class.java))
            } catch (e: IllegalStateException) {
                // Android will not let a service start from the background just now; the next time the app opens tries again.
            }
        },
        stop = { appContext.stopService(Intent(appContext, LinkService::class.java)) },
    )

    override val meFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { MeViewModel(prefs, sessions, permissions, phoneLog, link, ::notificationsAllowed) }
    }

    override val memoryFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { MemoryViewModel(api, sessions) }
    }

    override val briefFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { BriefViewModel(api, sessions) }
    }

    override val controlFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ControlViewModel(api, sessions) }
    }

    override val pauseFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { PauseViewModel(api, sessions) }
    }

    override val activityFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ActivityViewModel(api, sessions) }
    }

    override val appsFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { AppsViewModel(api, sessions) }
    }

    override val routinesFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { RoutinesViewModel(api, sessions) }
    }

    override val tasteFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.me.TasteViewModel(api, sessions) }
    }
    override val providerUsageFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.me.ProviderUsageViewModel(api, sessions) }
    }
    override val modelPickFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.chat.ModelPickViewModel(modelPickStore, api, sessions) }
    }
    override val modelUsageFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.me.ModelUsageViewModel(api, sessions) }
    }
    override val primaryChannelFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.me.PrimaryChannelViewModel(api, sessions) }
    }

    override val studyFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { StudyViewModel(api, sessions) }
    }

    override val agentFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { AgentViewModel(api, sessions) }
    }

    override val feedFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { FeedViewModel(api, sessions) }
    }

    override val files: ng.spectra.app.data.LibraryGateway get() = api

    override val computerFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ComputerViewModel(api, sessions) }
    }

    override val codeFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { CodeListViewModel(api, sessions) }
    }

    override fun codeSessionFactory(id: Long): ViewModelProvider.Factory = viewModelFactory {
        initializer { CodeSessionViewModel(id, api, sessions) }
    }

    override val libraryFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { LibraryViewModel(api, sessions) }
    }

    override fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer {
            ChatViewModel(
                chatRepository, sessions, target.channelId, target.title, target.teammate,
                canGoBack = target.channelId != "general",
                incognito = target.incognito,
                firstMessage = target.firstMessage,
            )
        }
    }

    override val preferences: Preferences get() = prefs

    override val chatsFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.chats.ChatsViewModel(api, sessions) }
    }
}
