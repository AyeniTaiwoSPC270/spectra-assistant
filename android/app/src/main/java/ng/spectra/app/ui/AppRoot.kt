package ng.spectra.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.ui.chat.ChatScreen
import ng.spectra.app.ui.chat.LocalFileSaver
import ng.spectra.app.ui.chat.downloadSaver
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TeammateModel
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
import ng.spectra.app.ui.theme.Spectra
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

private val ChatTargetSaver = listSaver<ChatTarget?, Any>(
    save = { target ->
        if (target == null) emptyList() else listOf(target.channelId, target.title, target.teammate?.name ?: "", target.teammate?.shape ?: 0, target.teammate?.hue ?: 0)
    },
    restore = { saved ->
        if (saved.isEmpty()) null
        else ChatTarget(
            saved[0] as String,
            saved[1] as String,
            (saved[2] as String).takeIf { it.isNotEmpty() }?.let { TeammateModel(it, saved[3] as Int, saved[4] as Int) },
        )
    },
)

/** Pair until there is a session, then the tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(graph: UiGraph, launch: LaunchRequest? = null, onLaunchHandled: () -> Unit = {}) {
    val session by graph.sessions.session.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val saver = remember(context, graph) { downloadSaver(context, graph.sessions) }
    CompositionLocalProvider(LocalFileSaver provides saver) {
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
 * The tabs, with three things that can be pushed over them: a topic channel's chat, the Everything
 * screen, and one task. Back peels them off in the opposite order; tapping a tab clears them all.
 */
@Composable
private fun MainShell(graph: UiGraph, launch: LaunchRequest?, onLaunchHandled: () -> Unit) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    var open by rememberSaveable(stateSaver = ChatTargetSaver) { mutableStateOf<ChatTarget?>(null) }
    var workOpen by rememberSaveable { mutableStateOf(false) }
    var runId by rememberSaveable { mutableStateOf<Long?>(null) }
    var memoryOpen by rememberSaveable { mutableStateOf(false) }
    var phoneLogOpen by rememberSaveable { mutableStateOf(false) }
    var briefOpen by rememberSaveable { mutableStateOf(false) }
    // A way in from outside (a notification, the widget, the tile): peel everything off, then show what it asked for.
    LaunchedEffect(launch) {
        if (launch == null) return@LaunchedEffect
        open = null
        workOpen = false
        runId = null
        memoryOpen = false
        phoneLogOpen = false
        briefOpen = false
        when (launch) {
            LaunchRequest.Work -> workOpen = true
            is LaunchRequest.Run -> runId = launch.id
            LaunchRequest.Ask -> tab = Tab.Chat
        }
        onLaunchHandled()
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val target = open
            val run = runId
            when {
                run != null -> {
                    BackHandler { runId = null }
                    RunDetailRoute(graph, run, onBack = { runId = null }, onOpenWork = {
                        runId = null
                        workOpen = true
                    })
                }
                workOpen -> {
                    BackHandler { workOpen = false }
                    WorkRoute(graph, onBack = { workOpen = false }, onOpenRun = { runId = it })
                }
                briefOpen -> {
                    BackHandler { briefOpen = false }
                    BriefRoute(graph, onBack = { briefOpen = false })
                }
                memoryOpen -> {
                    BackHandler { memoryOpen = false }
                    MemoryRoute(graph, onBack = { memoryOpen = false })
                }
                phoneLogOpen -> {
                    BackHandler { phoneLogOpen = false }
                    PhoneLogRoute(graph, onBack = { phoneLogOpen = false })
                }
                target != null -> {
                    BackHandler { open = null }
                    ChatRoute(graph, target, onBack = { open = null }, onOpenRun = { runId = it })
                }
                tab == Tab.Home -> HomeRoute(
                    graph,
                    onOpen = { row -> if (row.id == "general") tab = Tab.Chat else open = ChatTarget(row.id, row.name, row.teammate) },
                    onWork = { workOpen = true },
                    onOpenRun = { runId = it },
                )
                tab == Tab.Team -> TeamRoute(graph, onAvatar = { tab = Tab.Chat })
                tab == Tab.Me -> MeRoute(graph, onAvatar = { tab = Tab.Chat }, onOpenMemory = { memoryOpen = true }, onOpenPhoneLog = { phoneLogOpen = true }, onOpenBrief = { briefOpen = true })
                else -> ChatRoute(graph, GeneralChat, onBack = {}, onOpenRun = { runId = it })
            }
        }
        BottomNav(tab, onSelect = {
            open = null
            workOpen = false
            runId = null
            memoryOpen = false
            phoneLogOpen = false
            briefOpen = false
            tab = it
        })
    }
}

@Composable
private fun HomeRoute(graph: UiGraph, onOpen: (ChannelRowModel) -> Unit, onWork: () -> Unit, onOpenRun: (Long) -> Unit) {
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
    HomeScreen(ui, onRetry = vm::retry, onOpen = onOpen, onNewChannel = newChannel::open, onWork = onWork, onNewTask = newTask::open)
    if (dialog.open) NewChannelDialog(dialog, newChannel::onName, newChannel::choose, newChannel::create, newChannel::dismiss)
    if (task.open) NewTaskDialog(task, newTask::onGoal, newTask::setPlansFirst, newTask::start, newTask::dismiss)
}

@Composable
private fun ChatRoute(graph: UiGraph, target: ChatTarget, onBack: () -> Unit, onOpenRun: (Long) -> Unit) {
    val vm: ChatViewModel = viewModel(key = "chat:${target.channelId}", factory = graph.chatFactory(target))
    val ui by vm.ui.collectAsStateWithLifecycle()
    // The state of each task a reply started, so its chip is not just a number.
    val work: WorkViewModel = viewModel(factory = graph.workFactory)
    val workUi by work.ui.collectAsStateWithLifecycle()
    val runs = (workUi as? WorkUi.Ready)?.all.orEmpty()
    // The mic: tap to dictate into the message box, or live conversation. Both stop whenever the screen is left.
    val voice: VoiceInputViewModel = viewModel(key = "voice:${target.channelId}", factory = graph.voiceFactory(target.channelId))
    val voiceState by voice.state.collectAsStateWithLifecycle()
    val latest by rememberUpdatedState(ui)
    val context = LocalContext.current
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) voice.onMic() else voice.denied()
    }
    LaunchedEffect(voice) {
        voice.transcripts.collect { words -> vm.onText(if (latest.composer.isBlank()) words else latest.composer.trimEnd() + " " + words) }
    }
    // A reply that arrives while this chat is open is read aloud when the owner has switched that on.
    LaunchedEffect(ui.messages, ui.loading) { voice.onMessages(ui.messages, loaded = !ui.loading) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { voice.leave() }
    DisposableEffect(voice) { onDispose { voice.leave() } }
    ChatScreen(
        ui,
        onText = vm::onText,
        onSend = vm::send,
        onStop = vm::stop,
        onRetry = vm::retry,
        onBack = onBack,
        runs = runs,
        onOpenRun = onOpenRun,
        voice = voiceState,
        onMic = {
            val allowed = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            // Stopping what is already running never needs the permission asked again.
            if (allowed || voiceState.recording || voiceState.live != null) voice.onMic() else microphone.launch(Manifest.permission.RECORD_AUDIO)
        },
        onStopLive = voice::stopLive,
    )
}

@Composable
private fun WorkRoute(graph: UiGraph, onBack: () -> Unit, onOpenRun: (Long) -> Unit) {
    val vm: WorkViewModel = viewModel(factory = graph.workFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    WorkScreen(ui, WorkActions(onBack, onOpenRun, vm::approve, vm::reject, vm::refresh, vm::dismissError))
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
