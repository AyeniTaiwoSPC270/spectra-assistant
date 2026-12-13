package ng.spectra.app.ui.me

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.ActivityCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.data.Power
import ng.spectra.app.ui.UiGraph

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

private fun permissionFor(power: Power): String? = when (power) {
    Power.Calendar -> Manifest.permission.READ_CALENDAR
    Power.Contacts -> Manifest.permission.READ_CONTACTS
    else -> null
}

private fun plural(count: Int, one: String, many: String) = if (count == 1) "1 $one" else "$count $many"

internal fun memoryLine(ui: MemoryUi): String = when {
    ui !is MemoryUi.Ready -> "What she has kept about you, and where each thing came from."
    ui.counts.told == 0 && ui.counts.auto == 0 -> "She is not holding on to anything about you yet."
    else -> "${plural(ui.counts.told, "thing", "things")} you told her, ${ui.counts.auto} she picked up on her own."
}

/** What the screens that show phone settings need: the state read back from the phone, and what each control does. */
internal class MeHost(val state: MeViewModel.State, val actions: MeActions)

/**
 * The part of the old Me tab that only an Activity can do: asking for a permission, or sending the owner to a
 * settings page. Both the Me tab and the new Settings screens use it, so there is one place that does it.
 */
@Composable
internal fun rememberMeHost(
    graph: UiGraph,
    onAvatar: () -> Unit = {},
    onOpenMemory: () -> Unit = {},
    onOpenPhoneLog: () -> Unit = {},
    onOpenBrief: () -> Unit = {},
    onOpenControl: () -> Unit = {},
    onOpenApps: () -> Unit = {},
    onOpenAgent: () -> Unit = {},
): MeHost {
    val vm: MeViewModel = viewModel(factory = graph.meFactory)
    val state by vm.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var asked by remember { mutableStateOf<String?>(null) }

    fun open(intent: Intent) {
        runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    fun appSettings() = open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        vm.refresh()
        val wanted = asked
        // Android stops asking after a second refusal, so the only way left is its settings page.
        val activity = context.activity()
        if (!granted && wanted != null && activity != null && !ActivityCompat.shouldShowRequestPermissionRationale(activity, wanted)) appSettings()
    }
    LaunchedEffect(vm) {
        vm.needs.collect { need ->
            when (need) {
                is Need.Permission -> permissionFor(need.power)?.let {
                    asked = it
                    permission.launch(it)
                }
                Need.ListenerAccess -> open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                Need.AccessibilityAccess -> open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.refresh() }

    val actions = MeActions(
        onAvatar = onAvatar,
        onVoiceMode = vm::setVoiceMode,
        onTheme = vm::setTheme,
        onSpeakReplies = vm::setSpeakReplies,
        onPlansFirst = vm::setPlansFirst,
        onListen = vm::setListen,
        onNotificationSettings = {
            open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        },
        onKeepListening = { open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) },
        onPower = vm::setPower,
        onFix = vm::fix,
        onOpenPhoneLog = onOpenPhoneLog,
        onOpenMemory = onOpenMemory,
        onOpenBrief = onOpenBrief,
        onOpenControl = onOpenControl,
        onOpenApps = onOpenApps,
        onOpenAgent = onOpenAgent,
        onAskUnpair = vm::askUnpair,
        onCancelUnpair = vm::cancelUnpair,
        onConfirmUnpair = vm::confirmUnpair,
    )
    return MeHost(state, actions)
}

/** The Me tab. It carries out what only an Activity can: asking for a permission, or sending him to a settings page. */
@Composable
fun MeRoute(graph: UiGraph, onAvatar: () -> Unit, onOpenMemory: () -> Unit, onOpenPhoneLog: () -> Unit, onOpenBrief: () -> Unit = {}, onOpenControl: () -> Unit = {}, onOpenApps: () -> Unit = {}, onOpenAgent: () -> Unit = {}, advanced: Boolean = false, onAdvanced: (Boolean) -> Unit = {}) {
    val host = rememberMeHost(graph, onAvatar, onOpenMemory, onOpenPhoneLog, onOpenBrief, onOpenControl, onOpenApps, onOpenAgent)
    val pinVm: PrimaryChannelViewModel = viewModel(factory = graph.primaryChannelFactory)
    val pinUi by pinVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { pinVm.load() }
    val tasteVm: TasteViewModel = viewModel(factory = graph.tasteFactory)
    val tasteUi by tasteVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { tasteVm.load() }
    val usageVm: ModelUsageViewModel = viewModel(factory = graph.modelUsageFactory)
    val usageUi by usageVm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { usageVm.load() }
    val memory: MemoryViewModel = viewModel(factory = graph.memoryFactory)
    val memoryUi by memory.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { memory.load() }

    MeScreen(
        host.state,
        memoryLine(memoryUi),
        host.actions,
        advanced = advanced,
        onAdvanced = onAdvanced,
        extra = {
            PrimaryChannelSection(pinUi, onChoose = pinVm::choose, onDismiss = pinVm::dismiss)
            TasteSection(tasteUi)
            ModelUsageSection(usageUi)
        },
    )
}

@Composable
fun MemoryRoute(graph: UiGraph, onBack: () -> Unit) {
    val vm: MemoryViewModel = viewModel(factory = graph.memoryFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    MemoryScreen(
        ui,
        MemoryActions(
            onBack = onBack,
            onRetry = vm::retry,
            onStartEdit = vm::startEdit,
            onEdit = vm::onEdit,
            onSave = vm::saveEdit,
            onAskForget = vm::askForget,
            onAskForgetLesson = vm::askForgetLesson,
            onAskForgetPicked = vm::askForgetPicked,
            onConfirm = vm::confirmForget,
            onCancel = vm::cancel,
        ),
    )
}

@Composable
fun BriefRoute(graph: UiGraph, onBack: () -> Unit) {
    val vm: BriefViewModel = viewModel(factory = graph.briefFactory)
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    BriefScreen(ui, BriefActions(onBack = onBack, onRetry = vm::retry, onMute = vm::mute, onUnmute = vm::unmute))
}

@Composable
fun PhoneLogRoute(graph: UiGraph, onBack: () -> Unit) {
    val vm: MeViewModel = viewModel(factory = graph.meFactory)
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.refresh() }
    PhoneLogScreen(state.recent, onBack, vm::clearLog)
}
