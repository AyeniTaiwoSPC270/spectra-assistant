package ng.spectra.app.ui.me

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Spectra

private fun channelName(channel: String) = when (channel) {
    "telegram" -> "Telegram"
    "whatsapp" -> "WhatsApp"
    else -> "This app"
}

/** Where she starts things. She still answers on whichever channel he wrote from. */
@Composable
fun PrimaryChannelSection(ui: PrimaryUi, onChoose: (String) -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val ready = ui as? PrimaryUi.Ready ?: return
    val c = Spectra.colors
    Section("Where she messages you first") {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ready.options.forEach { option -> ChoiceChip(channelName(option.channel), option.channel == ready.primary, { onChoose(option.channel) }) }
        }
        SText(
            "Reminders, updates on your jobs and her morning brief go here. She still answers on whichever one you write to her from.",
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
        ready.options.filter { !it.connected && it.channel != "app" }.forEach {
            SText("${channelName(it.channel)} is not connected right now.", style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        ready.error?.let { message ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall, color = c.needs)
                    TextAction("Dismiss", onDismiss)
                }
            }
        }
    }
}
