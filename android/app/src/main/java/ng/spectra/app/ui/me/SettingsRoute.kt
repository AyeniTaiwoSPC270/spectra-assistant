package ng.spectra.app.ui.me

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.ui.UiGraph
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraSwitch
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.control.PauseViewModel
import ng.spectra.app.ui.theme.Spectra

/** Where each page of Settings can lead. */
class SettingsLinks(
    val onOpenMemory: () -> Unit = {},
    val onOpenPhoneLog: () -> Unit = {},
    val onOpenBrief: () -> Unit = {},
    val onOpenControl: () -> Unit = {},
    val onOpenApps: () -> Unit = {},
    val onOpenAgent: () -> Unit = {},
    val onOpenCode: () -> Unit = {},
)

/**
 * Settings, in the shape of Claude's: a list of pages, each opening its own. The controls are the ones the old You
 * tab had, grouped by what they are about, plus Account (the name she uses) and Usage.
 */
@Composable
fun SettingsRoute(graph: UiGraph, onBack: () -> Unit, links: SettingsLinks) {
    var pageName by rememberSaveable { mutableStateOf<String?>(null) }
    val page = pageName?.let { name -> SettingsPage.entries.firstOrNull { it.name == name } }
    // Back from a page goes to the list; from the list the shell's own handler closes Settings.
    BackHandler(enabled = page != null) { pageName = null }
    val host = rememberMeHost(
        graph,
        onOpenMemory = links.onOpenMemory,
        onOpenPhoneLog = links.onOpenPhoneLog,
        onOpenBrief = links.onOpenBrief,
        onOpenControl = links.onOpenControl,
        onOpenApps = links.onOpenApps,
        onOpenAgent = links.onOpenAgent,
    )
    SettingsScreen(page, onPage = { pageName = it?.name }, onBack = onBack, onOpenPersonality = links.onOpenAgent, onOpenCode = links.onOpenCode) { current ->
        SettingsPageBody(current, graph, host, links)
    }
}

@Composable
private fun SettingsPageBody(page: SettingsPage, graph: UiGraph, host: MeHost, links: SettingsLinks) {
    when (page) {
        SettingsPage.Account -> AccountPage(graph, host)
        SettingsPage.Usage -> UsagePage(graph)
        SettingsPage.Appearance -> AppearanceSection(host.state, host.actions)
        SettingsPage.Notifications -> UpdatesSection(host.state, host.actions)
        SettingsPage.Voice -> VoiceSection(host.state, host.actions)
        SettingsPage.Capabilities -> CapabilitiesPage(graph, host)
        SettingsPage.Privacy -> PrivacyPage(graph, host)
        SettingsPage.Connections -> ConnectionsPage(graph, links)
    }
}

@Composable
private fun AccountPage(graph: UiGraph, host: MeHost) {
    val prefs = graph.preferences
    var name by remember { mutableStateOf(prefs.displayName) }
    var greeting by remember { mutableStateOf(prefs.personalGreeting) }
    Section("You") {
        SpectraTextField(
            value = name,
            onValueChange = {
                name = it.take(40)
                prefs.displayName = name
            },
            label = "What should she call you?",
            placeholder = "Your name",
        )
        SpectraSwitch(
            "Personalized greetings",
            greeting,
            {
                greeting = it
                prefs.personalGreeting = it
            },
            description = "Greet you by name on the New chat screen. The name stays on this phone.",
        )
    }
    ThisPhoneSection(host.state, host.actions)
}

@Composable
private fun UsagePage(graph: UiGraph) {
    val vm: ProviderUsageViewModel = viewModel(factory = graph.providerUsageFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    var days by remember { mutableIntStateOf(7) }
    LaunchedEffect(days) { vm.load(days) }
    Section("Window") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChoiceChip("Today", days == 1, { days = 1 })
            ChoiceChip("7 days", days == 7, { days = 7 })
            ChoiceChip("30 days", days == 30, { days = 30 })
        }
        SText("Every model she calls, including memory search and re-ranking. Counts only: no words from any chat are stored here.", style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft)
    }
    if (ui.usage != null) {
        ProviderUsageSection(ui, onToggle = vm::toggle)
    } else {
        Section("Model usage") { SText("Usage is not available right now.", style = Spectra.type.bodySmall, color = Spectra.colors.inkSoft) }
    }
}

@Composable
private fun CapabilitiesPage(graph: UiGraph, host: MeHost) {
    val pauseVm: PauseViewModel = viewModel(factory = graph.pauseFactory)
    val pause by pauseVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { pauseVm.load() }
    if (pause.loaded) {
        Section("Pause") {
            SpectraSwitch(
                "Pause Spectra",
                pause.paused,
                pauseVm::set,
                description = if (pause.paused) "She is paused. Nothing starts and nothing is sent on her own." else "Stops everything she would start on her own, until you switch it off.",
                enabled = !pause.busy,
            )
        }
    }
    Section("Tasks") {
        SpectraSwitch(
            "Show me the plan before a task starts",
            host.state.plansFirst,
            host.actions.onPlansFirst,
            description = "For tasks you start with New task. You can change it for one task there.",
        )
    }
    PowersSection(host.state, host.actions)
    Section("Rules") {
        SText("Choose what she may do without asking, and start over if you want to.")
        TextAction("Rules and reset", host.actions.onOpenControl)
    }
}

@Composable
private fun PrivacyPage(graph: UiGraph, host: MeHost) {
    val memory: MemoryViewModel = viewModel(factory = graph.memoryFactory)
    val memoryUi by memory.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { memory.load() }
    Section("Memory") {
        SText(memoryLine(memoryUi))
        TextAction("See what she remembers", host.actions.onOpenMemory)
    }
    Section("Incognito chats") {
        SText("An incognito chat is not saved to your history and is kept out of what she remembers about you. She does not read her memories there, and she cannot save anything from it.")
        SText(
            "It lives on the server only while the chat is open, and is dropped when you delete it, when the server restarts, or after two idle hours. " +
                "It is not hidden from the model provider that writes her replies, and a reminder or task you ask for there is still kept.",
            style = Spectra.type.bodySmall,
            color = Spectra.colors.inkSoft,
        )
    }
    Section("Morning brief") {
        SText("At 7:30 each morning: what ran overnight, what is on today, your inbox and what is waiting on you. Read only.")
        TextAction("See today's brief and mute things", host.actions.onOpenBrief)
    }
    Section("What she asked your phone") {
        TextAction("See the log", host.actions.onOpenPhoneLog)
    }
}

@Composable
private fun ConnectionsPage(graph: UiGraph, links: SettingsLinks) {
    val pinVm: PrimaryChannelViewModel = viewModel(factory = graph.primaryChannelFactory)
    val pinUi by pinVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { pinVm.load() }
    PrimaryChannelSection(pinUi, onChoose = pinVm::choose, onDismiss = pinVm::dismiss, modifier = Modifier)
    Section("Connected apps") {
        SText("The accounts and tools she can use for you.")
        TextAction("Connect apps", links.onOpenApps)
    }
}
