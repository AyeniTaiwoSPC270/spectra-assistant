package ng.spectra.app.ui

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ChatRepository
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.FakeBriefGateway
import ng.spectra.app.data.FakeAgentGateway
import ng.spectra.app.data.FakeAttachmentReader
import ng.spectra.app.data.FakeCodeGateway
import ng.spectra.app.data.FakeComputerGateway
import ng.spectra.app.data.FakeControlGateway
import ng.spectra.app.data.FakeShareGateway
import ng.spectra.app.data.FakeFeedGateway
import ng.spectra.app.data.FakeLibraryGateway
import ng.spectra.app.data.FakeRoutinesGateway
import ng.spectra.app.data.FakeMemoryGateway
import ng.spectra.app.data.FakeTeamGateway
import ng.spectra.app.data.FakeVoiceGateway
import ng.spectra.app.data.FakeWorkGateway
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.Preferences
import ng.spectra.app.data.WorkRepository
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpokenAudio
import ng.spectra.app.ui.agent.AgentViewModel
import ng.spectra.app.ui.apps.AppsViewModel
import ng.spectra.app.ui.chat.AttachViewModel
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.feed.FeedViewModel
import ng.spectra.app.ui.code.CodeListViewModel
import ng.spectra.app.ui.code.CodeSessionViewModel
import ng.spectra.app.ui.computer.ComputerViewModel
import ng.spectra.app.ui.library.LibraryViewModel
import ng.spectra.app.ui.routines.RoutinesViewModel
import ng.spectra.app.ui.control.ActivityViewModel
import ng.spectra.app.ui.control.ControlViewModel
import ng.spectra.app.ui.control.PauseViewModel
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.phone.PhoneActivityLog
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.me.BriefViewModel
import ng.spectra.app.ui.me.FakeLinkSwitch
import ng.spectra.app.ui.me.FakePermissions
import ng.spectra.app.ui.me.MeViewModel
import ng.spectra.app.ui.me.MemoryViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamViewModel
import ng.spectra.app.ui.voice.VoiceInputViewModel
import ng.spectra.app.ui.work.NewTaskViewModel
import ng.spectra.app.ui.work.RunDetailViewModel
import ng.spectra.app.ui.work.WorkViewModel
import ng.spectra.app.voice.FakeClipRecorder
import ng.spectra.app.voice.Speaker

/** A speaker that plays nothing, for tests that do not look at reading aloud. */
private object SilentSpeaker : Speaker {
    override suspend fun speak(audio: SpokenAudio) = Unit
    override fun stop() = Unit
}

/**
 * The same wiring as the real graph, over fakes. Each later screen adds its own fake here with a
 * default, so a test names only the ones it cares about.
 */
class TestGraph(
    override val sessions: SessionManager,
    private val gateway: FakeGateway = FakeGateway(),
    private val team: FakeTeamGateway = FakeTeamGateway(),
    private val work: FakeWorkGateway = FakeWorkGateway(),
    private val prefs: Preferences = InMemoryPreferences(),
    private val memory: FakeMemoryGateway = FakeMemoryGateway(),
    private val brief: FakeBriefGateway = FakeBriefGateway(),
    val control: FakeControlGateway = FakeControlGateway(),
    val routines: FakeRoutinesGateway = FakeRoutinesGateway(),
    val study: ng.spectra.app.data.FakeStudyGateway = ng.spectra.app.data.FakeStudyGateway(),
    val agent: FakeAgentGateway = FakeAgentGateway(),
    val feed: FakeFeedGateway = FakeFeedGateway(),
    val library: FakeLibraryGateway = FakeLibraryGateway(),
    val computer: FakeComputerGateway = FakeComputerGateway(),
    val code: FakeCodeGateway = FakeCodeGateway(),
    val share: FakeShareGateway = FakeShareGateway(),
    val reader: FakeAttachmentReader = FakeAttachmentReader(),
    private val permissions: FakePermissions = FakePermissions(),
    val link: FakeLinkSwitch = FakeLinkSwitch(),
    val phoneLog: PhoneActivityLog = PhoneActivityLog(null),
    val chatsGateway: ng.spectra.app.data.FakeChatsGateway = ng.spectra.app.data.FakeChatsGateway(),
) : UiGraph {
    override val pairFactory: ViewModelProvider.Factory = viewModelFactory { initializer { PairViewModel(gateway, sessions, "Test phone") } }
    override val homeFactory: ViewModelProvider.Factory = viewModelFactory { initializer { HomeViewModel(HomeRepository(gateway), sessions) { 8 } } }
    override val newChannelFactory: ViewModelProvider.Factory = viewModelFactory { initializer { NewChannelViewModel(gateway, sessions) } }
    override val teamFactory: ViewModelProvider.Factory = viewModelFactory { initializer { TeamViewModel(team, sessions) } }
    private val workRepository = WorkRepository(work, { session -> gateway.events(session) })
    override val workFactory: ViewModelProvider.Factory = viewModelFactory { initializer { WorkViewModel(workRepository, work, sessions) } }
    override fun runDetailFactory(id: Long): ViewModelProvider.Factory =
        viewModelFactory { initializer { RunDetailViewModel(work, { session -> gateway.events(session) }, sessions, id) } }
    override val newTaskFactory: ViewModelProvider.Factory = viewModelFactory { initializer { NewTaskViewModel(work, sessions, prefs) } }

    override val meFactory: ViewModelProvider.Factory = viewModelFactory { initializer { MeViewModel(prefs, sessions, permissions, phoneLog, link) { true } } }
    override val memoryFactory: ViewModelProvider.Factory = viewModelFactory { initializer { MemoryViewModel(memory, sessions) } }
    override val briefFactory: ViewModelProvider.Factory = viewModelFactory { initializer { BriefViewModel(brief, sessions) } }
    override val controlFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ControlViewModel(control, sessions) } }
    override val pauseFactory: ViewModelProvider.Factory = viewModelFactory { initializer { PauseViewModel(control, sessions) } }
    override val activityFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ActivityViewModel(control, sessions) } }
    override val appsFactory: ViewModelProvider.Factory = viewModelFactory { initializer { AppsViewModel(control, sessions) } }
    override val routinesFactory: ViewModelProvider.Factory = viewModelFactory { initializer { RoutinesViewModel(routines, sessions) } }
    override val studyFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.study.StudyViewModel(study, sessions) } }
    override val tasteFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.me.TasteViewModel(object : ng.spectra.app.data.TasteGateway {
        override suspend fun taste(session: ng.spectra.app.data.Session) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
    }, sessions) } }
    override val providerUsageFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.me.ProviderUsageViewModel(object : ng.spectra.app.data.ProviderUsageGateway {
        override suspend fun providerUsage(session: ng.spectra.app.data.Session, days: Int) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
        override suspend fun requestLog(session: ng.spectra.app.data.Session, provider: String, model: String) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
    }, sessions) } }
    override val modelPickFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.chat.ModelPickViewModel(ng.spectra.app.data.ModelPickStore(), object : ng.spectra.app.data.ModelPickGateway {
        override suspend fun chatModels(session: ng.spectra.app.data.Session) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
    }, sessions) } }
    override val modelUsageFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.me.ModelUsageViewModel(object : ng.spectra.app.data.ModelUsageGateway {
        override suspend fun modelUsage(session: ng.spectra.app.data.Session, days: Int) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
    }, sessions) } }
    override val primaryChannelFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ng.spectra.app.ui.me.PrimaryChannelViewModel(object : ng.spectra.app.data.PrimaryChannelGateway {
        override suspend fun primaryChannel(session: ng.spectra.app.data.Session) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
        override suspend fun setPrimaryChannel(session: ng.spectra.app.data.Session, channel: String) = ng.spectra.app.data.ApiResult.Failed(ng.spectra.app.data.FailureKind.Server, "not in tests")
    }, sessions) } }
    override val agentFactory: ViewModelProvider.Factory = viewModelFactory { initializer { AgentViewModel(agent, sessions) } }
    override val feedFactory: ViewModelProvider.Factory = viewModelFactory { initializer { FeedViewModel(feed, sessions) } }
    override val libraryFactory: ViewModelProvider.Factory = viewModelFactory { initializer { LibraryViewModel(library, sessions) } }
    override val files: ng.spectra.app.data.LibraryGateway get() = library
    override val computerFactory: ViewModelProvider.Factory = viewModelFactory { initializer { ComputerViewModel(computer, sessions) } }
    override val codeFactory: ViewModelProvider.Factory = viewModelFactory { initializer { CodeListViewModel(code, sessions) } }
    override fun codeSessionFactory(id: Long): ViewModelProvider.Factory =
        viewModelFactory { initializer { CodeSessionViewModel(id, code, sessions) } }

    override fun attachFactory(channelId: String): ViewModelProvider.Factory =
        viewModelFactory { initializer { AttachViewModel(reader, share, sessions, channelId, FakeClipRecorder()) } }

    override fun voiceFactory(channelId: String): ViewModelProvider.Factory = viewModelFactory {
        initializer { VoiceInputViewModel(prefs, FakeVoiceGateway(), sessions, FakeClipRecorder(), SilentSpeaker, liveFactory = { error("live voice is not used in this test") }) }
    }

    override fun chatFactory(target: ChatTarget): ViewModelProvider.Factory = viewModelFactory {
        initializer { ChatViewModel(ChatRepository(gateway), sessions, target.channelId, target.title, target.teammate, target.channelId != "general", target.incognito, target.firstMessage) }
    }

    override val preferences: Preferences get() = prefs

    override val chatsFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { ng.spectra.app.ui.chats.ChatsViewModel(chatsGateway, sessions, searchDelayMs = 0) }
    }
}
