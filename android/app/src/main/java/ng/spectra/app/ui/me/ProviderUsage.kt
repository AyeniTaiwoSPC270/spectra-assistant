package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.ModelUsageDto
import ng.spectra.app.data.ProviderQuotaDto
import ng.spectra.app.data.ProviderUsageDto
import ng.spectra.app.data.ProviderUsageGateway
import ng.spectra.app.data.ProviderUsageResponse
import ng.spectra.app.data.RequestLogDto
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Spectra

data class ProviderUsageUi(
    /** Null until the server has answered, or when it cannot. */
    val usage: ProviderUsageResponse? = null,
    /** The model whose single requests are open, as "provider|model", and what has loaded for it. */
    val openModel: String? = null,
    val requests: List<RequestLogDto>? = null,
)

/** Usage per provider with its quota where one is known, and the single requests behind one model. Read only. */
class ProviderUsageViewModel(
    private val gateway: ProviderUsageGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val mutable = MutableStateFlow(ProviderUsageUi())
    val ui: StateFlow<ProviderUsageUi> = mutable.asStateFlow()

    fun load(days: Int = 30) {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.providerUsage(session, days)) {
                is ApiResult.Ok -> mutable.value = mutable.value.copy(usage = result.value)
                is ApiResult.Failed -> if (result.kind == FailureKind.Unauthorized) sessions.clear()
            }
        }
    }

    /** Open one model's requests, or close it if it is already open. */
    fun toggle(provider: String, model: String) {
        val key = "$provider|$model"
        if (mutable.value.openModel == key) {
            mutable.value = mutable.value.copy(openModel = null, requests = null)
            return
        }
        mutable.value = mutable.value.copy(openModel = key, requests = null)
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.requestLog(session, provider, model)) {
                is ApiResult.Ok -> if (mutable.value.openModel == key) mutable.value = mutable.value.copy(requests = result.value.items)
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) sessions.clear()
                    if (mutable.value.openModel == key) mutable.value = mutable.value.copy(requests = emptyList())
                }
            }
        }
    }
}

/** "Resets at 4:40 PM" within a day, "Resets Dec 20, 2:00 AM" beyond it. */
internal fun resetText(resetsAtMs: Long, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    val at = Instant.ofEpochMilli(resetsAtMs).atZone(zone)
    val soon = resetsAtMs - nowMs < 24 * 3_600_000L
    val pattern = if (soon) "h:mm a" else "MMM d, h:mm a"
    return "Resets " + (if (soon) "at " else "") + at.format(DateTimeFormatter.ofPattern(pattern, Locale.US))
}

internal fun requestTime(atMs: Long, zone: ZoneId = ZoneId.systemDefault()): String =
    Instant.ofEpochMilli(atMs).atZone(zone).format(DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US))

/** What a purpose is called to read: "embed" is the memory search, "rerank" the re-ordering of what it found. */
internal fun purposeLabel(purpose: String): String = when (purpose) {
    "chat" -> "Chat"
    "embed" -> "Memory search (embedding)"
    "rerank" -> "Re-ranking"
    "router" -> "Router"
    "summarize" -> "Summary"
    "vision" -> "Pictures"
    "transcribe" -> "Voice in"
    "tts" -> "Voice out"
    else -> purpose.replaceFirstChar { it.uppercase() }
}

private fun amount(row: ModelUsageDto): String = when {
    row.audioSeconds > 0 -> "${row.audioSeconds}s heard"
    row.chars > 0 -> "${tokenCount(row.chars)} characters spoken"
    else -> "${tokenCount(row.tokensIn)} in · ${tokenCount(row.tokensOut)} out"
}

private fun requestAmount(r: RequestLogDto): String = when {
    r.audioSeconds > 0 -> "${r.audioSeconds.toLong()}s heard"
    r.chars > 0 -> "${tokenCount(r.chars)} characters"
    else -> "${tokenCount(r.tokensIn)} in · ${tokenCount(r.tokensOut)} out"
}

/** A bar for how much of a limit is used, with a line saying so in words for anyone who cannot see the bar. */
@Composable
private fun QuotaBar(quota: ProviderQuotaDto, nowMs: Long) {
    val c = Spectra.colors
    val words = "${quota.percent}% of the limit used (${quota.used} of ${quota.limit} ${quota.unit})"
    Column(Modifier.fillMaxWidth().semantics { contentDescription = words }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            SText(resetText(quota.resetsAt, nowMs), style = Spectra.type.bodySmall, color = c.inkSoft)
            SText("${quota.percent}%", style = Spectra.type.bodySmall)
        }
        Box(Modifier.fillMaxWidth().height(8.dp).background(c.ground, Spectra.shapes.pill)) {
            Box(Modifier.fillMaxHeight().fillMaxWidth((quota.percent.coerceIn(0, 100)) / 100f).background(c.primary, Spectra.shapes.pill))
        }
        SText("${quota.used} of ${quota.limit} ${quota.unit} used", style = Spectra.type.bodySmall, color = c.inkSoft)
    }
}

@Composable
private fun ProviderCard(provider: ProviderUsageDto, ui: ProviderUsageUi, nowMs: Long, onToggle: (String, String) -> Unit) {
    val c = Spectra.colors
    CardColumn(spacing = 8.dp) {
        SText(provider.provider.replaceFirstChar { it.uppercase() }, style = Spectra.type.heading)
        SText(
            "${provider.calls} requests · ${tokenCount(provider.tokensIn)} in · ${tokenCount(provider.tokensOut)} out · ${spendText(provider.costUsd, provider.spendKnown)}" +
                if (provider.failed > 0) " · ${provider.failed} failed" else "",
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
        val quota = provider.quota
        if (quota != null) QuotaBar(quota, nowMs) else SText("This provider does not report a limit.", style = Spectra.type.bodySmall, color = c.inkSoft)
        provider.models.forEach { row ->
            val key = "${provider.provider}|${row.model}"
            val open = ui.openModel == key
            Column(
                Modifier.fillMaxWidth().pressable({ onToggle(provider.provider, row.model) }, Role.Button).padding(vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    SText(row.model, Modifier.weight(1f), style = Spectra.type.bodySmall)
                    SText(if (open) "▴" else "▾", style = Spectra.type.bodySmall, color = c.inkSoft)
                }
                SText(
                    "${row.calls} requests · ${amount(row)} · ${spendText(row.costUsd, row.spendKnown)}" + if (row.failed > 0) " · ${row.failed} failed" else "",
                    style = Spectra.type.bodySmall,
                    color = c.inkSoft,
                )
                if (open) RequestList(ui.requests)
            }
        }
    }
}

@Composable
private fun RequestList(requests: List<RequestLogDto>?) {
    val c = Spectra.colors
    Column(Modifier.fillMaxWidth().padding(top = 4.dp, start = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        when {
            requests == null -> SText("Loading…", style = Spectra.type.bodySmall, color = c.inkSoft)
            requests.isEmpty() -> SText("No single requests are kept for this model yet.", style = Spectra.type.bodySmall, color = c.inkSoft)
            else -> requests.forEach { r ->
                SText(
                    "${requestTime(r.at)} · ${purposeLabel(r.purpose)} · " + if (r.ok) requestAmount(r) else "failed",
                    style = Spectra.type.bodySmall,
                    color = if (r.ok) c.ink else c.needs,
                )
            }
        }
    }
}

/** Every provider she uses, one card each, with the quota the provider reports and each model's requests. */
@Composable
fun ProviderUsageSection(ui: ProviderUsageUi, onToggle: (String, String) -> Unit, nowMs: Long = System.currentTimeMillis()) {
    val usage = ui.usage ?: return
    val c = Spectra.colors
    if (usage.providers.isEmpty()) {
        Section("Model usage") { SText("No model calls in this window.", style = Spectra.type.bodySmall, color = c.inkSoft) }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        usage.providers.forEach { ProviderCard(it, ui, nowMs, onToggle) }
        val t = usage.total
        SText(
            "All providers: ${t.calls} requests · ${tokenCount(t.tokensIn)} in · ${tokenCount(t.tokensOut)} out · ${spendText(t.costUsd, t.spendKnown)}",
            style = Spectra.type.bodySmall,
            color = c.inkSoft,
        )
    }
}
