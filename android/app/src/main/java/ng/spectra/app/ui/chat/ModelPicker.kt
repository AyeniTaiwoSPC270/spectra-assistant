package ng.spectra.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChatModelDto
import ng.spectra.app.data.Effort
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.ModelPickGateway
import ng.spectra.app.data.ModelPickStore
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.Scrim
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Spectra

/** What the message box shows under it, and what the picker offers. [selected] null is Auto. */
data class ModelPickUi(
    val models: List<ChatModelDto> = emptyList(),
    val selected: ChatModelDto? = null,
    val effort: Effort = Effort.Medium,
    val open: Boolean = false,
) {
    /** "Auto", or the model's name with its thinking level when it has one. */
    val label: String
        get() = when {
            selected == null -> "Auto"
            selected.supportsEffort -> "${selected.name} · ${effort.label}"
            else -> selected.name
        }
}

class ModelPickViewModel(
    private val store: ModelPickStore,
    private val gateway: ModelPickGateway,
    private val sessions: SessionManager,
) : ViewModel() {
    private val open = MutableStateFlow(false)

    val ui: StateFlow<ModelPickUi> = combine(store.available, store.selectedRoute, store.effort, open) { models, route, effort, isOpen ->
        ModelPickUi(models, models.firstOrNull { it.route == route }, effort, isOpen)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ModelPickUi())

    /** Ask the server which models there are. A phone that cannot is left with Auto only. */
    fun load() {
        val session = sessions.session.value ?: return
        viewModelScope.launch {
            when (val result = gateway.chatModels(session)) {
                is ApiResult.Ok -> store.setModels(result.value.items)
                is ApiResult.Failed -> if (result.kind == FailureKind.Unauthorized) sessions.clear()
            }
        }
    }

    fun show() {
        open.value = true
        load()
    }

    fun hide() {
        open.value = false
    }

    fun select(route: String?) {
        store.select(route)
    }

    fun setEffort(value: Effort) {
        store.setEffort(value)
    }
}

/** What the message box can do about the model: open the picker, pick one, set the thinking level, close. */
data class ModelPickActions(
    val onOpen: () -> Unit = {},
    val onSelect: (String?) -> Unit = {},
    val onEffort: (Effort) -> Unit = {},
    val onClose: () -> Unit = {},
)

/** The small line under the message box: which model answers, tapped to change it. */
@Composable
fun ModelChip(ui: ModelPickUi, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Row(
        modifier.heightIn(min = 40.dp).pressable(onClick, Role.Button).padding(horizontal = 8.dp).semantics { contentDescription = "Model: ${ui.label}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        SText(ui.label, style = Spectra.type.bodySmall, color = c.ink)
        SText("▾", style = Spectra.type.bodySmall, color = c.inkSoft)
    }
}

/**
 * Pick the model that answers: Auto, where Spectra chooses, or one of her chat models. A model that
 * takes a thinking level shows it underneath. Drawn in the screen over a dimmed chat; tapping outside closes it.
 */
@Composable
fun ModelPicker(ui: ModelPickUi, onSelect: (String?) -> Unit, onEffort: (Effort) -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(
        modifier.fillMaxSize().background(Scrim).pointerInput(Unit) { detectTapGestures { onDismiss() } },
        contentAlignment = Alignment.BottomCenter,
    ) {
        CardColumn(Modifier.navigationBarsPadding().padding(12.dp).pointerInput(Unit) { detectTapGestures { } }, spacing = 8.dp) {
            SText("Model", style = Spectra.type.heading)
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                PickRow("Auto", "Spectra chooses for each message", ui.selected == null) { onSelect(null) }
                ui.models.forEach { model ->
                    PickRow(model.name, model.provider, ui.selected?.route == model.route) { onSelect(model.route) }
                }
            }
            if (ui.selected?.supportsEffort == true) {
                SText("Thinking", style = Spectra.type.bodySmall, color = c.inkSoft)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Effort.entries.forEach { level -> ChoiceChip(level.label, ui.effort == level, { onEffort(level) }) }
                }
            }
            TextAction("Done", onDismiss)
        }
    }
}

@Composable
private fun PickRow(name: String, detail: String, selected: Boolean, onClick: () -> Unit) {
    val c = Spectra.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { this.selected = selected }.pressable(onClick, Role.RadioButton),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            SText(name, style = Spectra.type.body)
            SText(detail, style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        if (selected) SText("✓", style = Spectra.type.body, color = c.primary)
    }
}
