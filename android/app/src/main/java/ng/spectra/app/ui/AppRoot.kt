package ng.spectra.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.study.StudyActions
import ng.spectra.app.ui.study.StudyScreen
import ng.spectra.app.ui.study.StudyViewModel
import ng.spectra.app.ui.theme.Space
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import android.net.Uri
import androidx.activity.result.PickVisualMediaRequest
import androidx.core.content.FileProvider
import ng.spectra.app.ui.chat.AndroidShareOut
import ng.spectra.app.ui.chat.AttachActions
import ng.spectra.app.ui.chat.LocalShareOut
import ng.spectra.app.ui.chat.AttachViewModel
import ng.spectra.app.ui.chat.ChatScreen
import ng.spectra.app.ui.chat.LocalFileSaver
import ng.spectra.app.ui.chat.downloadSaver
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.agent.AgentActions
import ng.spectra.app.ui.agent.AgentScreen
import ng.spectra.app.ui.agent.AgentViewModel
import ng.spectra.app.ui.apps.AppsActions
import ng.spectra.app.ui.apps.AppsScreen
import ng.spectra.app.ui.apps.AppsViewModel
import ng.spectra.app.ui.code.CodeListActions
import ng.spectra.app.ui.code.CodeListScreen
import ng.spectra.app.ui.code.CodeListViewModel
import ng.spectra.app.ui.code.CodeSessionActions
import ng.spectra.app.ui.code.CodeSessionScreen
import ng.spectra.app.ui.code.CodeSessionViewModel
import ng.spectra.app.ui.computer.ComputerActions
import ng.spectra.app.ui.computer.ComputerScreen
import ng.spectra.app.ui.computer.ComputerViewModel
import ng.spectra.app.ui.control.ActivityPanel
import ng.spectra.app.ui.control.ActivityViewModel
import ng.spectra.app.ui.control.ControlActions
import ng.spectra.app.ui.control.ControlScreen
import ng.spectra.app.ui.control.ControlViewModel
import ng.spectra.app.ui.control.PauseViewModel
import ng.spectra.app.ui.feed.FeedActions
import ng.spectra.app.ui.feed.FeedScreen
import ng.spectra.app.ui.feed.FeedUi
import ng.spectra.app.ui.feed.FeedViewModel
import ng.spectra.app.ui.library.LibraryActions
import ng.spectra.app.ui.library.LibraryScreen
import ng.spectra.app.ui.library.LibraryViewModel
import ng.spectra.app.ui.library.asFile
import ng.spectra.app.ui.library.reviseDraft
import ng.spectra.app.ui.routines.RoutinesActions
import ng.spectra.app.ui.routines.RoutinesScreen
import ng.spectra.app.ui.routines.RoutinesUi
import ng.spectra.app.ui.routines.RoutinesViewModel
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelDialog
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.me.BriefRoute
import ng.spectra.app.ui.me.MeRoute
import ng.spectra.app.ui.me.MemoryRoute
import ng.spectra.app.ui.me.PhoneLogRoute
import ng.spectra.app.ui.pair.PairScreen
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.team.TeamActions
import ng.spectra.app.ui.team.TeamScreen
import ng.spectra.app.ui.team.TeamViewModel
import ng.spectra.app.data.AttachmentTypes
import ng.spectra.app.ui.theme.Spectra
import java.io.File
import ng.spectra.app.ui.voice.VoiceInputViewModel
import ng.spectra.app.ui.work.NewTaskDialog
import ng.spectra.app.ui.work.NewTaskViewModel
import ng.spectra.app.ui.work.RunDetailActions
import ng.spectra.app.ui.work.RunDetailScreen
import ng.spectra.app.ui.work.RunDetailViewModel
import ng.spectra.app.ui.work.WorkActions
import ng.spectra.app.ui.work.WorkScreen
import ng.spectra.app.ui.work.WorkUi
import ng.spectra.app.ui.work.WorkViewModel

/** Which chat is open: #general (the Chat tab) or a topic channel pushed over Home. */
data class ChatTarget(val channelId: String, val title: String, val teammate: TeammateModel?)

val GeneralChat = ChatTarget("general", "#general", null)

/** Pair until there is a session, then the tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(graph: UiGraph, launch: LaunchRequest? = null, onLaunchHandled: () -> Unit = {}) {
    val session by graph.sessions.session.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val saver = remember(context, graph) { downloadSaver(context, graph.sessions) }
    val shareOut = remember(context, graph) { AndroidShareOut(context, graph.sessions, graph.files) }
    CompositionLocalProvider(LocalFileSaver provides saver, LocalShareOut provides shareOut) {
    Box(Modifier.fillMaxSize().background(Spectra.colors.ground)) {
        if (session == null) {
            val vm: PairViewModel = viewModel(factory = graph.pairFactory)
            val state by vm.state.collectAsStateWithLifecycle()
            PairScreen(state, vm::onAddress, vm::onCode, vm::submit)
        } else {
            MainShell(graph, launch, onLaunchHandled)
        }
    }
    }
}

/**
 * The tabs, with one screen that can be pushed over them (see [Overlay]). Back peels it off; tapping a
 * tab clears it. A task opened from Everything or from a chat goes back to that screen.
 */
@Composable
private fun MainShell(graph: UiGraph, launch: LaunchRequest?, onLaunchHandled: () -> Unit) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    var advancedOpen by rememberSaveable { mutableStateOf(false) }
    // "Revise this" on an Artifact: the start of a message waiting in the Chat box. He finishes it and sends it.
    var reviseDraft by remember { mutableStateOf<String?>(null) }
    var overlay by rememberSaveable(stateSaver = OverlaySaver) { mutableStateOf<Overlay?>(null) }
    val revise: (ng.spectra.app.data.LibraryItemDto) -> Unit = {
        reviseDraft = it.reviseDraft()
        overlay = null
        tab = Tab.Chat
    }
    // A way in from outside (a notification, the widget, the tile): peel the overlay off, then show what it asked for.
    LaunchedEffect(launch) {
        if (launch == null) return@LaunchedEffect
        overlay = null
        when (launch) {
            LaunchRequest.Work -> tab = Tab.Work
            is LaunchRequest.Run -> overlay = Overlay.Run(launch.id)
            LaunchRequest.Ask -> tab = Tab.Chat
        }
        onLaunchHandled()
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (val current = overlay) {
                is Overlay.Run -> {
                    BackHandler { overlay = current.back }
                    RunDetailRoute(graph, current.id, onBack = { overlay = current.back }, onOpenWork = {
                        overlay = null
                        tab = Tab.Work
                    })
                }
                Overlay.Work -> {
                    BackHandler { overlay = null }
                    WorkRoute(graph, onBack = { overlay = null }, onOpenRun = { overlay = Overlay.Run(it, back = Overlay.Work) })
                }
                Overlay.Brief -> {
                    BackHandler { overlay = null }
                    BriefRoute(graph, onBack = { overlay = null })
                }
                Overlay.Memory -> {
                    BackHandler { overlay = null }
                    MemoryRoute(graph, onBack = { overlay = null })
                }
                Overlay.PhoneLog -> {
                    BackHandler { overlay = null }
                    PhoneLogRoute(graph, onBack = { overlay = null })
                }
                is Overlay.Chat -> {
                    BackHandler { overlay = null }
                    ChatRoute(graph, current.target, onBack = { overlay = null }, onOpenRun = { overlay = Overlay.Run(it, back = current) })
                }
                Overlay.Control -> {
                    BackHandler { overlay = null }
                    ControlRoute(graph, onBack = { overlay = null })
                }
                Overlay.Apps -> {
                    BackHandler { overlay = null }
                    AppsRoute(graph, onBack = { overlay = null })
                }
                Overlay.Routines -> {
                    BackHandler { overlay = null }
                    RoutinesRoute(graph, onBack = { overlay = null }, onOpenRun = { overlay = Overlay.Run(it, back = Overlay.Routines) })
                }
                Overlay.Agent -> {
                    BackHandler { overlay = null }
                    AgentRoute(graph, onBack = { overlay = null }, onOpenMemory = { overlay = Overlay.Memory })
                }
                Overlay.Feed -> {
                    BackHandler { overlay = null }
                    FeedRoute(graph, onBack = { overlay = null }, onOpenRun = { overlay = Overlay.Run(it, back = Overlay.Feed) })
                }
                Overlay.Library -> {
                    BackHandler { overlay = null }
                    LibraryRoute(graph, onBack = { overlay = null }, onRevise = revise)
                }
                Overlay.Computer -> {
                    BackHandler { overlay = null }
                    ComputerRoute(graph, onBack = { overlay = null }, onOpenRoutines = { overlay = Overlay.Routines })
                }
                Overlay.Code -> {
                    BackHandler { overlay = null }
                    CodeRoute(graph, onBack = { overlay = null }, onOpenSession = { overlay = Overlay.CodeSession(it) })
                }
                is Overlay.CodeSession -> {
                    BackHandler { overlay = Overlay.Code }
                    CodeSessionRoute(graph, current.id, onBack = { overlay = Overlay.Code })
                }
                null -> when (tab) {
                    Tab.Home -> HomeRoute(
                        graph,
                        onOpen = { row -> if (row.id == "general") tab = Tab.Chat else overlay = Overlay.Chat(ChatTarget(row.id, row.name, row.teammate)) },
                        onWork = { tab = Tab.Work },
                        onOpenRun = { overlay = Overlay.Run(it) },
                        onIdeas = { overlay = Overlay.Feed },
                        onLibrary = { overlay = Overlay.Library },
                        onRoutines = { overlay = Overlay.Routines },
                        onComputer = { overlay = Overlay.Computer },
                        onCode = { overlay = Overlay.Code },
                    )
                    Tab.Work -> WorkTab(
                        graph,
                        onOpenRun = { overlay = Overlay.Run(it) },
                        onAvatar = { tab = Tab.Chat },
                        onRevise = revise,
                    )
                    Tab.You -> MeRoute(
                        graph,
                        onAvatar = { tab = Tab.Chat },
                        onOpenMemory = { overlay = Overlay.Memory },
                        onOpenPhoneLog = { overlay = Overlay.PhoneLog },
                        onOpenBrief = { overlay = Overlay.Brief },
                        onOpenControl = { overlay = Overlay.Control },
                        onOpenApps = { overlay = Overlay.Apps },
                        onOpenAgent = { overlay = Overlay.Agent },
                        advanced = advancedOpen,
                        onAdvanced = { advancedOpen = it },
                    )
                    Tab.Chat -> ChatRoute(
                        graph,
                        GeneralChat,
                        onBack = {},
                        onOpenRun = { overlay = Overlay.Run(it) },
                        draft = reviseDraft,
                        onDraftUsed = { reviseDraft = null },
                    )
                }
            }
        }
        BottomNav(tab, onSelect = {
            overlay = null
            tab = it
        })
    }
}

@Composable
private fun HomeRoute(
    graph: UiGraph,
    onOpen: (ChannelRowModel) -> Unit,
    onWork: () -> Unit,
    onOpenRun: (Long) -> Unit,
    onIdeas: () -> Unit,
    onLibrary: () -> Unit,
    onRoutines: () -> Unit,
    onComputer: () -> Unit,
    onCode: () -> Unit,
) {
    val vm: HomeViewModel = viewModel(factory = graph.homeFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    val newChannel: NewChannelViewModel = viewModel(factory = graph.newChannelFactory)
    val dialog by newChannel.state.collectAsStateWithLifecycle()
    val newTask: NewTaskViewModel = viewModel(factory = graph.newTaskFactory)
    val task by newTask.state.collectAsStateWithLifecycle()
    // A task he just started opens at once, on its plan if it is waiting for his go-ahead.
    LaunchedEffect(task.started) {
        task.started?.let {
            onOpenRun(it)
            newTask.consumeStarted()
        }
    }
    // The Pause switch: read when Home opens and after each change.
    val pauseVm: PauseViewModel = viewModel(factory = graph.pauseFactory)
    val pause by pauseVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { pauseVm.load() }
    HomeScreen(
        ui,
        onRetry = vm::retry,
        onOpen = onOpen,
        onNewChannel = newChannel::open,
        onWork = onWork,
        onNewTask = newTask::open,
        pause = pause,
        onPause = pauseVm::set,
        onIdeas = onIdeas,
        onLibrary = onLibrary,
        onRoutines = onRoutines,
        onComputer = onComputer,
        onCode = onCode,
    )
    if (dialog.open) NewChannelDialog(dialog, newChannel::onName, newChannel::choose, newChannel::create, newChannel::dismiss)
    if (task.open) NewTaskDialog(task, newTask::onGoal, newTask::setPlansFirst, newTask::start, newTask::dismiss)
}

@Composable
private fun ChatRoute(graph: UiGraph, target: ChatTarget, onBack: () -> Unit, onOpenRun: (Long) -> Unit, draft: String? = null, onDraftUsed: () -> Unit = {}) {
    val vm: ChatViewModel = viewModel(key = "chat:${target.channelId}", factory = graph.chatFactory(target))
    val ui by vm.ui.collectAsStateWithLifecycle()
    // A message waiting for him from "Revise this": placed in the box, never sent for him.
    LaunchedEffect(draft) {
        if (draft != null) {
            vm.onText(draft)
            onDraftUsed()
        }
    }
    // The state of each task a reply started, so its chip is not just a number.
    val work: WorkViewModel = viewModel(factory = graph.workFactory)
    val workUi by work.ui.collectAsStateWithLifecycle()
    val runs = (workUi as? WorkUi.Ready)?.all.orEmpty()
    // The mic: tap to dictate into the message box, or live conversation. Both stop whenever the screen is left.
    val voice: VoiceInputViewModel = viewModel(key = "voice:${target.channelId}", factory = graph.voiceFactory(target.channelId))
    val voiceState by voice.state.collectAsStateWithLifecycle()
    val latest by rememberUpdatedState(ui)
    val context = LocalContext.current
    // Something attached to a message: a picture, a file or a voice note.
    val attachVm: AttachViewModel = viewModel(key = "attach:${target.channelId}", factory = graph.attachFactory(target.channelId))
    val attach by attachVm.ui.collectAsStateWithLifecycle()
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let { attachVm.pick(it.toString()) } }
    val document = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { attachVm.pick(it.toString()) } }
    var cameraFile by remember { mutableStateOf<File?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val file = cameraFile
        if (taken && file != null) attachVm.pick(Uri.fromFile(file).toString())
    }
    val voiceNotePermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) attachVm.startVoice() else attachVm.notice("I need the microphone to record a voice note.")
    }
    // A message sent with something attached clears the box, as a plain one does.
    LaunchedEffect(attach.sent) { if (attach.sent > 0) vm.onText("") }
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) voice.onMic() else voice.denied()
    }
    LaunchedEffect(voice) {
        voice.transcripts.collect { words -> vm.onText(if (latest.composer.isBlank()) words else latest.composer.trimEnd() + " " + words) }
    }
    // A reply that arrives while this chat is open is read aloud when the owner has switched that on.
    LaunchedEffect(ui.messages, ui.loading) { voice.onMessages(ui.messages, loaded = !ui.loading) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        voice.leave()
        attachVm.leave()
    }
    DisposableEffect(voice, attachVm) {
        onDispose {
            voice.leave()
            attachVm.leave()
        }
    }
    ChatScreen(
        ui,
        onText = vm::onText,
        onSend = { if (attach.attachment != null) attachVm.send(latest.composer) else vm.send() },
        onStop = vm::stop,
        onRetry = vm::retry,
        onBack = onBack,
        runs = runs,
        onOpenRun = onOpenRun,
        voice = voiceState,
        onMic = {
            val allowed = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            // One microphone, one thing at a time: a voice note being recorded comes first.
            if (attach.recording) return@ChatScreen
            // Stopping what is already running never needs the permission asked again.
            if (allowed || voiceState.recording || voiceState.live != null) voice.onMic() else microphone.launch(Manifest.permission.RECORD_AUDIO)
        },
        onStopLive = voice::stopLive,
        attach = attach,
        attachActions = AttachActions(
            onOpenMenu = attachVm::openMenu,
            onCloseMenu = attachVm::closeMenu,
            onPhoto = {
                attachVm.closeMenu()
                photo.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            },
            onCamera = {
                attachVm.closeMenu()
                // One picture at a time, in the cache, with the last one cleared first.
                val folder = File(context.cacheDir, "shared").also { it.mkdirs() }
                folder.listFiles()?.forEach { it.delete() }
                val file = File(folder, "camera-${System.currentTimeMillis()}.jpg")
                cameraFile = file
                camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.files", file))
            },
            onFile = {
                attachVm.closeMenu()
                document.launch(AttachmentTypes.pickable)
            },
            onVoice = {
                if (voiceState.recording || voiceState.live != null) {
                    attachVm.notice("Finish what you are saying first.")
                } else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    attachVm.startVoice()
                } else {
                    attachVm.closeMenu()
                    voiceNotePermission.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
            onStopVoice = attachVm::stopVoice,
            onClear = attachVm::clear,
            onDismissError = attachVm::dismissError,
        ),
    )
}

@Composable
private fun WorkRoute(graph: UiGraph, onBack: () -> Unit, onOpenRun: (Long) -> Unit, topLevel: Boolean = false) {
    val vm: WorkViewModel = viewModel(factory = graph.workFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    val activityVm: ActivityViewModel = viewModel(factory = graph.activityFactory)
    val activity by activityVm.ui.collectAsStateWithLifecycle()
    var showActivity by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(showActivity) { if (showActivity) activityVm.load() }
    WorkScreen(
        ui,
        WorkActions(onBack, onOpenRun, vm::approve, vm::reject, vm::refresh, vm::dismissError),
        showActivity = showActivity,
        onShowActivity = { showActivity = it },
        activityContent = { ActivityPanel(activity, onRetry = activityVm::load, onMore = activityVm::loadMore) },
        topLevel = topLevel,
    )
}

/** The Work tab: tasks and jobs, the roster of her teammates, what she made (Artifacts) and study, under one switch. */
@Composable
private fun WorkTab(graph: UiGraph, onOpenRun: (Long) -> Unit, onAvatar: () -> Unit, onRevise: (ng.spectra.app.data.LibraryItemDto) -> Unit) {
    var section by rememberSaveable { mutableStateOf("tasks") }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (section) {
                "tasks" -> WorkRoute(graph, onBack = {}, onOpenRun = onOpenRun, topLevel = true)
                "study" -> StudyRoute(graph)
                "artifacts" -> LibraryRoute(graph, onBack = {}, topLevel = true, onRevise = onRevise)
                else -> TeamRoute(graph, onAvatar = onAvatar)
            }
        }
        Row(
            Modifier.fillMaxWidth().background(Spectra.colors.surface).padding(horizontal = Space.gutter, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ChoiceChip("Tasks", section == "tasks", { section = "tasks" })
            ChoiceChip("Team", section == "team", { section = "team" })
            ChoiceChip("Artifacts", section == "artifacts", { section = "artifacts" })
            ChoiceChip("Study", section == "study", { section = "study" })
        }
    }
}

/** The Study area under Work: his courses, exams and lectures, entered by hand, and the week planned around them. */
@Composable
private fun StudyRoute(graph: UiGraph) {
    val vm: StudyViewModel = viewModel(factory = graph.studyFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    StudyScreen(
        ui,
        StudyActions(
            onRetry = vm::retry,
            onAddCourse = vm::addCourse,
            onAddExam = vm::addExam,
            onAddSlot = vm::addSlot,
            onAskForget = vm::askForget,
            onCancelForget = vm::cancelForget,
            onConfirmForget = vm::confirmForget,
            onDismiss = vm::dismiss,
        ),
    )
}

@Composable
private fun CodeRoute(graph: UiGraph, onBack: () -> Unit, onOpenSession: (Long) -> Unit) {
    val vm: CodeListViewModel = viewModel(factory = graph.codeFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    // A session he just started opens at once.
    val started = (ui as? ng.spectra.app.ui.code.CodeListUi.Ready)?.started
    LaunchedEffect(started) {
        if (started != null) {
            vm.consumeStarted()
            onOpenSession(started)
        }
    }
    CodeListScreen(
        ui,
        CodeListActions(
            onBack = onBack,
            onRetry = vm::retry,
            onOpenSession = onOpenSession,
            onNew = vm::openSheet,
            onGoal = vm::onGoal,
            onMode = vm::setMode,
            onStart = vm::start,
            onDismissSheet = vm::dismissSheet,
            onDismissError = vm::dismissError,
        ),
    )
}

@Composable
private fun CodeSessionRoute(graph: UiGraph, id: Long, onBack: () -> Unit) {
    val vm: CodeSessionViewModel = viewModel(key = "code:$id", factory = graph.codeSessionFactory(id))
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(id) { vm.load() }
    // Reading the session happens only while this screen is showing, and stops the moment it is not.
    LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.startWatching() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.stopWatching() }
    DisposableEffect(vm) {
        vm.startWatching()
        onDispose { vm.stopWatching() }
    }
    CodeSessionScreen(
        ui,
        CodeSessionActions(
            onBack = onBack,
            onRetry = vm::retry,
            onStop = vm::stop,
            onMode = vm::cycleMode,
            onDecide = vm::decide,
            onDiff = vm::openDiff,
            onCloseDiff = vm::closeDiff,
            onDismissError = vm::dismissError,
        ),
    )
}

@Composable
private fun ComputerRoute(graph: UiGraph, onBack: () -> Unit, onOpenRoutines: () -> Unit) {
    val vm: ComputerViewModel = viewModel(factory = graph.computerFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    val saved = (ui as? ng.spectra.app.ui.computer.ComputerUi.Ready)?.savedRoutine
    // Looking at her browser happens only while this screen is showing, and stops the moment it is not.
    LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.startWatching() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.stopWatching() }
    DisposableEffect(vm) {
        vm.startWatching()
        onDispose { vm.stopWatching() }
    }
    ComputerScreen(
        ui,
        ComputerActions(
            onBack = onBack,
            onRetry = vm::retry,
            onControl = vm::control,
            onRelease = vm::release,
            onTeach = vm::startTeach,
            onAskStopTeach = vm::askStopTeach,
            onTeachName = vm::onTeachName,
            onCancelName = vm::cancelName,
            onSaveTeach = vm::stopTeach,
            onOpenRoutines = {
                if (saved != null) vm.consumeSaved()
                onOpenRoutines()
            },
            onDismiss = vm::dismissError,
        ),
    )
}

@Composable
private fun LibraryRoute(graph: UiGraph, onBack: () -> Unit, topLevel: Boolean = false, onRevise: ((ng.spectra.app.data.LibraryItemDto) -> Unit)? = null) {
    val vm: LibraryViewModel = viewModel(factory = graph.libraryFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    // Saving uses the same download the chat uses, with the same token and the same server only.
    val saver = LocalFileSaver.current
    val out = LocalShareOut.current
    LibraryScreen(
        ui,
        LibraryActions(
            onBack = onBack,
            onRetry = vm::retry,
            onFilter = vm::setFilter,
            onSelect = vm::select,
            onMore = vm::loadMore,
            onSave = { saver(it.asFile()) },
            onShare = { out.shareFile(it.asFile()) },
            onRevise = onRevise,
            onAskDelete = vm::askDelete,
            onCancelDelete = vm::cancelDelete,
            onConfirmDelete = vm::confirmDelete,
            onDismiss = vm::dismissError,
        ),
        thumbnail = vm::thumbnail,
        topLevel = topLevel,
    )
}

@Composable
private fun AppsRoute(graph: UiGraph, onBack: () -> Unit) {
    val vm: AppsViewModel = viewModel(factory = graph.appsFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    AppsScreen(
        ui,
        AppsActions(
            onBack = onBack,
            onRetry = vm::retry,
            onCeiling = vm::setCeiling,
            onOpenToken = vm::openToken,
            onToken = vm::onToken,
            onCancelToken = vm::cancelToken,
            onSaveToken = vm::saveToken,
            onAskDisconnect = vm::askDisconnect,
            onCancelDisconnect = vm::cancelDisconnect,
            onConfirmDisconnect = vm::confirmDisconnect,
            onDismiss = vm::dismissError,
        ),
    )
}

@Composable
private fun RoutinesRoute(graph: UiGraph, onBack: () -> Unit, onOpenRun: (Long) -> Unit) {
    val vm: RoutinesViewModel = viewModel(factory = graph.routinesFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    // A routine he just ran opens its task at once.
    val ran = (ui as? RoutinesUi.Ready)?.ranRun
    LaunchedEffect(ran) {
        if (ran != null) {
            onOpenRun(ran)
            vm.consumeRan()
        }
    }
    RoutinesScreen(
        ui,
        RoutinesActions(
            onBack = onBack,
            onRetry = vm::retry,
            onApprove = vm::approve,
            onReject = vm::reject,
            onEnable = vm::enable,
            onDisable = vm::disable,
            onRun = vm::run,
            onToggleSteps = vm::toggleSteps,
            onAskDelete = vm::askDelete,
            onCancelDelete = vm::cancelDelete,
            onConfirmDelete = vm::confirmDelete,
            onDismiss = vm::dismissError,
        ),
    )
}

@Composable
private fun AgentRoute(graph: UiGraph, onBack: () -> Unit, onOpenMemory: () -> Unit) {
    val vm: AgentViewModel = viewModel(factory = graph.agentFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    AgentScreen(
        ui,
        AgentActions(
            onBack = onBack,
            onRetry = vm::retry,
            onPersona = vm::onPersona,
            onSavePersona = vm::savePersona,
            onInstruction = vm::onInstruction,
            onAddInstruction = vm::addInstruction,
            onDropInstruction = vm::dropInstruction,
            onOpenMemory = onOpenMemory,
            onDismiss = vm::dismissError,
        ),
    )
}

@Composable
private fun FeedRoute(graph: UiGraph, onBack: () -> Unit, onOpenRun: (Long) -> Unit) {
    val vm: FeedViewModel = viewModel(factory = graph.feedFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    // An idea he just started opens its plan at once, because he reviews it before anything runs.
    val started = (ui as? FeedUi.Ready)?.startedRun
    LaunchedEffect(started) {
        if (started != null) {
            onOpenRun(started)
            vm.consumeStarted()
        }
    }
    FeedScreen(
        ui,
        FeedActions(
            onBack = onBack,
            onRetry = vm::retry,
            onEnabled = vm::setEnabled,
            onRefresh = vm::refresh,
            onLike = { vm.vote(it, up = true) },
            onDislike = { vm.vote(it, up = false) },
            onDismissIdea = vm::dismiss,
            onDoIt = vm::start,
            onDismiss = vm::dismissMessage,
        ),
    )
}

@Composable
private fun ControlRoute(graph: UiGraph, onBack: () -> Unit) {
    val vm: ControlViewModel = viewModel(factory = graph.controlFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    ControlScreen(
        ui,
        ControlActions(
            onBack = onBack,
            onRetry = vm::retry,
            onMode = vm::setMode,
            onAskReset = vm::askReset,
            onCancelReset = vm::cancelReset,
            onConfirmReset = vm::confirmReset,
            onDismiss = vm::dismissMessage,
        ),
    )
}

@Composable
private fun RunDetailRoute(graph: UiGraph, id: Long, onBack: () -> Unit, onOpenWork: () -> Unit) {
    val vm: RunDetailViewModel = viewModel(key = "run:$id", factory = graph.runDetailFactory(id))
    val ui by vm.ui.collectAsStateWithLifecycle()
    RunDetailScreen(
        ui,
        RunDetailActions(
            onBack = onBack,
            onRetry = vm::retry,
            onGoAhead = vm::goAhead,
            onOpenChange = vm::openChange,
            onCloseChange = vm::closeChange,
            onNote = vm::onNote,
            onChange = vm::change,
            onPause = vm::pause,
            onResume = vm::resume,
            onAskStop = vm::askStop,
            onCancelStop = vm::cancelStop,
            onConfirmStop = vm::confirmStop,
            onOpenWork = onOpenWork,
        ),
    )
}

@Composable
private fun TeamRoute(graph: UiGraph, onAvatar: () -> Unit) {
    val vm: TeamViewModel = viewModel(factory = graph.teamFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    // Opening the tab looks at the team again, so a teammate made in chat is there when he arrives.
    LaunchedEffect(Unit) { vm.load() }
    TeamScreen(
        ui,
        TeamActions(
            onAvatar = onAvatar,
            onRetry = vm::retry,
            onNew = vm::openCreate,
            onOpen = vm::openEdit,
            onName = vm::onName,
            onRole = vm::onRole,
            onTool = vm::toggleTool,
            onShape = vm::pickShape,
            onHue = vm::pickHue,
            onSave = vm::save,
            onDismiss = vm::dismissEditor,
            onAskDrop = vm::askDrop,
            onCancelDrop = vm::cancelDrop,
            onConfirmDrop = vm::confirmDrop,
        ),
    )
}
