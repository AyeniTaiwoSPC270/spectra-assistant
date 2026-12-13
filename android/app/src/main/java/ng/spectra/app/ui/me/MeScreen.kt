package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.Power
import ng.spectra.app.data.ThemeMode
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraSwitch
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Everything the Me screen can ask for, so the screen itself holds no state. */
data class MeActions(
    val onAvatar: () -> Unit = {},
    val onVoiceMode: (VoiceMode) -> Unit = {},
    val onTheme: (ThemeMode) -> Unit = {},
    val onSpeakReplies: (Boolean) -> Unit = {},
    val onPlansFirst: (Boolean) -> Unit = {},
    val onListen: (Boolean) -> Unit = {},
    val onNotificationSettings: () -> Unit = {},
    val onKeepListening: () -> Unit = {},
    val onPower: (Power, Boolean) -> Unit = { _, _ -> },
    val onFix: (Power) -> Unit = {},
    val onOpenPhoneLog: () -> Unit = {},
    val onOpenMemory: () -> Unit = {},
    val onOpenBrief: () -> Unit = {},
    val onOpenControl: () -> Unit = {},
    val onOpenApps: () -> Unit = {},
    val onOpenAgent: () -> Unit = {},
    val onAskUnpair: () -> Unit = {},
    val onCancelUnpair: () -> Unit = {},
    val onConfirmUnpair: () -> Unit = {},
)

@Composable
internal fun Section(title: String, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    CardColumn(modifier, spacing = 8.dp) {
        SText(title.uppercase(), style = Spectra.type.label, color = Spectra.colors.inkSoft)
        content()
    }
}

/** How she talks and listens, whether she may message first, what she can reach on this phone, what she remembers, and this phone. */
@Composable
fun MeScreen(
    state: MeViewModel.State,
    memoryLine: String,
    actions: MeActions,
    modifier: Modifier = Modifier,
    /** Whether the Advanced section is open. The app shell holds it, so it stays open after a trip into Control. */
    advanced: Boolean = false,
    onAdvanced: (Boolean) -> Unit = {},
    /** Something else for the day-to-day part of the screen, put after Updates (where she messages him first). */
    extra: (@Composable () -> Unit)? = null,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            TopBar("You", CharState.Idle, actions.onAvatar)
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                AppearanceSection(state, actions)
                VoiceSection(state, actions)
                UpdatesSection(state, actions)
                extra?.invoke()
                Section("Tasks") {
                    SpectraSwitch(
                        "Show me the plan before a task starts",
                        state.plansFirst,
                        actions.onPlansFirst,
                        description = "For tasks you start with New task. You can change it for one task there.",
                    )
                }
                Section("Her personality") {
                    SText("How she is, and the standing instructions you have given her.")
                    TextAction("Shape her personality", actions.onOpenAgent)
                }
                Section("Morning brief") {
                    SText("At 7:30 each morning: what ran overnight, what is on today, your inbox and what is waiting on you. Read only.")
                    TextAction("See today's brief and mute things", actions.onOpenBrief)
                }
                Section("Memory") {
                    SText(memoryLine)
                    TextAction("See what she remembers", actions.onOpenMemory)
                }
                // Everything technical lives here, closed by default: what she may do without asking,
                // what she can reach on this phone, and the connection details.
                Section("Advanced") {
                    SText("Permissions, rules, connected apps and connection details.", style = Spectra.type.bodySmall, color = c.inkSoft)
                    TextAction(if (advanced) "Hide advanced settings" else "Show advanced settings", { onAdvanced(!advanced) })
                }
                if (advanced) {
                    Section("Control") {
                        SText("Choose what she may do without asking, and start over if you want to.")
                        TextAction("Rules and reset", actions.onOpenControl)
                        TextAction("Connect apps", actions.onOpenApps)
                    }
                    PowersSection(state, actions)
                    ThisPhoneSection(state, actions)
                }
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
internal fun AppearanceSection(state: MeViewModel.State, actions: MeActions) {
    Section("Appearance") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChoiceChip("Phone", state.theme == ThemeMode.System, { actions.onTheme(ThemeMode.System) })
            ChoiceChip("Light", state.theme == ThemeMode.Light, { actions.onTheme(ThemeMode.Light) })
            ChoiceChip("Dark", state.theme == ThemeMode.Dark, { actions.onTheme(ThemeMode.Dark) })
        }
        SText(
            if (state.theme == ThemeMode.System) "Following your phone's light or dark setting." else "Always ${state.theme.name.lowercase()}, whatever the phone does.",
            style = Spectra.type.bodySmall,
            color = Spectra.colors.inkSoft,
        )
    }
}

@Composable
internal fun VoiceSection(state: MeViewModel.State, actions: MeActions) {
    val c = Spectra.colors
    Section("Voice") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChoiceChip("Tap to talk", state.voiceMode == VoiceMode.Tap, { actions.onVoiceMode(VoiceMode.Tap) })
            ChoiceChip("Live", state.voiceMode == VoiceMode.Live, { actions.onVoiceMode(VoiceMode.Live) })
        }
        SText(
            if (state.voiceMode == VoiceMode.Tap) {
                "Tap the mic and speak. Your words land in the message box for you to check; nothing is sent until you send it."
            } else {
                "A back-and-forth: she listens, answers aloud and listens again. You can talk over her to stop her."
            },
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
        SText("Live only listens while the screen is open.", style = Spectra.type.bodySmall, color = c.inkSoft)
        SpectraSwitch(
            "Read her replies aloud",
            state.speakReplies,
            actions.onSpeakReplies,
            description = "A reply that arrives while a chat is open is spoken. Live conversation always speaks.",
        )
    }
}

@Composable
internal fun UpdatesSection(state: MeViewModel.State, actions: MeActions) {
    val c = Spectra.colors
    Section("Updates") {
        SpectraSwitch(
            "Let her message me first",
            state.listen,
            actions.onListen,
            description = "Keeps a small connection open so she can tell you when a task needs you.",
        )
        SText(
            if (state.notificationsAllowed) "Notifications are on" else "Notifications are off. She cannot tell you anything while they are.",
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextAction("Notification settings", actions.onNotificationSettings)
            TextAction("Keep her listening", actions.onKeepListening)
        }
    }
}

@Composable
internal fun PowersSection(state: MeViewModel.State, actions: MeActions) {
    Section("What she can reach on this phone") {
        PowerRows(state.powers, actions.onPower, actions.onFix)
        TextAction("See what she asked your phone", actions.onOpenPhoneLog)
        SText(
            "She can read these when you ask her something. She sets an alarm only when you ask for one, and never sends a text without you tapping send.",
            style = Spectra.type.bodySmall,
            color = Spectra.colors.inkSoft,
        )
    }
}

@Composable
internal fun ThisPhoneSection(state: MeViewModel.State, actions: MeActions) {
    val c = Spectra.colors
    Section("This phone") {
        SText(state.deviceName.ifBlank { "This phone" }, style = Spectra.type.heading)
        SText(state.server, style = Spectra.type.bodySmall, color = c.inkSoft)
        if (!state.confirmUnpair) {
            TextAction("Unpair this phone", actions.onAskUnpair, color = c.needs)
        } else {
            SText(
                "Unpair this phone? It forgets this server, switches every power off and clears what she asked of it. " +
                    "To cut its access completely, remove it under Devices on the dashboard.",
                style = Spectra.type.bodySmall,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep it paired", actions.onCancelUnpair, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("Unpair", actions.onConfirmUnpair, Modifier.weight(1f))
            }
        }
    }
}
