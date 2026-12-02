package ng.spectra.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.chat.ChatScreen
import ng.spectra.app.ui.chat.ChatViewModel
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.home.NewChannelDialog
import ng.spectra.app.ui.home.NewChannelViewModel
import ng.spectra.app.ui.pair.PairScreen
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.theme.Spectra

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

/** Pair until there is a session, then the three tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(
    sessions: SessionManager,
    pairFactory: ViewModelProvider.Factory,
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    chatFactory: (ChatTarget) -> ViewModelProvider.Factory,
) {
    val session by sessions.session.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Spectra.colors.ground)) {
        if (session == null) {
            val vm: PairViewModel = viewModel(factory = pairFactory)
            val state by vm.state.collectAsStateWithLifecycle()
            PairScreen(state, vm::onAddress, vm::onCode, vm::submit)
        } else {
            MainShell(homeFactory, newChannelFactory, chatFactory)
        }
    }
}

@Composable
private fun MainShell(
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    chatFactory: (ChatTarget) -> ViewModelProvider.Factory,
) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    var open by rememberSaveable(stateSaver = ChatTargetSaver) { mutableStateOf<ChatTarget?>(null) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val target = open
            when {
                target != null -> {
                    BackHandler { open = null }
                    ChatRoute(target, chatFactory, onBack = { open = null })
                }
                tab == Tab.Home -> HomeRoute(
                    homeFactory,
                    newChannelFactory,
                    onOpen = { row -> if (row.id == "general") tab = Tab.Chat else open = ChatTarget(row.id, row.name, row.teammate) },
                )
                tab == Tab.Team -> ComingSoon("Team", "The team room is still being painted.", onAvatar = { tab = Tab.Chat })
                else -> ChatRoute(GeneralChat, chatFactory, onBack = {})
            }
        }
        BottomNav(tab, onSelect = {
            open = null
            tab = it
        })
    }
}

@Composable
private fun HomeRoute(
    homeFactory: ViewModelProvider.Factory,
    newChannelFactory: ViewModelProvider.Factory,
    onOpen: (ChannelRowModel) -> Unit,
) {
    val vm: HomeViewModel = viewModel(factory = homeFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    val newChannel: NewChannelViewModel = viewModel(factory = newChannelFactory)
    val dialog by newChannel.state.collectAsStateWithLifecycle()
    HomeScreen(ui, onRetry = vm::retry, onOpen = onOpen, onNewChannel = newChannel::open)
    if (dialog.open) NewChannelDialog(dialog, newChannel::onName, newChannel::choose, newChannel::create, newChannel::dismiss)
}

@Composable
private fun ChatRoute(target: ChatTarget, chatFactory: (ChatTarget) -> ViewModelProvider.Factory, onBack: () -> Unit) {
    val vm: ChatViewModel = viewModel(key = "chat:${target.channelId}", factory = chatFactory(target))
    val ui by vm.ui.collectAsStateWithLifecycle()
    ChatScreen(ui, onText = vm::onText, onSend = vm::send, onStop = vm::stop, onRetry = vm::retry, onBack = onBack)
}

@Composable
private fun ComingSoon(title: String, body: String, onAvatar: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TopBar(title, CharState.Asleep, onAvatar = onAvatar)
        EmptyState("Not yet", body)
    }
}
