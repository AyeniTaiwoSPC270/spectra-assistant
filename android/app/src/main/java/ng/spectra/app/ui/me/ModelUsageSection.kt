package ng.spectra.app.ui.me

import androidx.compose.runtime.Composable
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.theme.Spectra
import java.util.Locale

internal fun tokenCount(n: Long): String = when {
    n >= 1_000_000 -> String.format(Locale.US, "%.2fM", n / 1_000_000.0)
    n >= 1_000 -> String.format(Locale.US, "%.1fk", n / 1_000.0)
    else -> n.toString()
}

internal fun spendText(cost: Double, known: Boolean): String =
    (if (known) "" else "at least ") + String.format(Locale.US, "$%.4f", cost)

/** What each model has used: tokens in, tokens out and spend, with the total underneath. */
@Composable
fun ModelUsageSection(ui: ModelUsageUi) {
    val ready = ui as? ModelUsageUi.Ready ?: return
    val c = Spectra.colors
    val usage = ready.usage
    Section("Model usage") {
        if (usage.items.isEmpty()) {
            SText("No model calls in the last ${usage.days} days.", style = Spectra.type.bodySmall, color = c.inkSoft)
            return@Section
        }
        usage.items.forEach { row ->
            SText("${row.provider} · ${row.model}", style = Spectra.type.bodySmall)
            // A voice model is counted in what it heard or said, a chat model in tokens.
            val amount = when {
                row.audioSeconds > 0 -> "${row.audioSeconds}s heard"
                row.chars > 0 -> "${tokenCount(row.chars)} characters spoken"
                else -> "${tokenCount(row.tokensIn)} in · ${tokenCount(row.tokensOut)} out"
            }
            SText(
                "$amount · ${spendText(row.costUsd, row.spendKnown)}" +
                    if (row.failed > 0) " · ${row.failed} failed" else "",
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
        }
        val t = usage.total
        SText(
            "Last ${usage.days} days: ${tokenCount(t.tokensIn)} in · ${tokenCount(t.tokensOut)} out · ${spendText(t.costUsd, t.spendKnown)}",
            style = Spectra.type.bodySmall,
        )
    }
}
