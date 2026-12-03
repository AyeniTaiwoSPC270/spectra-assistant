package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.LessonDto
import ng.spectra.app.data.MemoryDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class MemoryActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onStartEdit: (Long) -> Unit = {},
    val onEdit: (String) -> Unit = {},
    val onSave: () -> Unit = {},
    val onAskForget: (Long) -> Unit = {},
    val onAskForgetLesson: (Long) -> Unit = {},
    val onAskForgetPicked: () -> Unit = {},
    val onConfirm: () -> Unit = {},
    val onCancel: () -> Unit = {},
)

/** Everything she keeps, and where each thing came from. Nothing is hidden and every forget asks first. */
@Composable
fun MemoryScreen(ui: MemoryUi, actions: MemoryActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("What she remembers", CharState.Idle, actions.onBack)
            when (ui) {
                MemoryUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Looking through what I remember", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is MemoryUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) {
                    SpectraButton("Try again", actions.onRetry)
                }
                is MemoryUi.Ready -> MemoryList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun Heading(text: String) {
    SText(text, Modifier.padding(top = 8.dp, start = 4.dp), style = Spectra.type.label, color = Spectra.colors.inkSoft)
}

@Composable
private fun MemoryList(ui: MemoryUi.Ready, actions: MemoryActions) {
    val c = Spectra.colors
    // Lessons and memories have separate id spaces, so the keys are prefixed to keep them apart.
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (ui.notice != null || ui.error != null) {
            item(key = "message") {
                ui.error?.let { message ->
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Spectre(CharState.Oops, 32.dp)
                        SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                    }
                }
                ui.notice?.let { SText(it, color = c.inkSoft) }
            }
        }
        if (ui.profile.isNotEmpty()) {
            item(key = "profile") {
                CardColumn(spacing = 6.dp) {
                    SText("ABOUT YOU", style = Spectra.type.label, color = c.inkSoft)
                    ui.profile.forEach { SText(it.content) }
                }
            }
        }
        item(key = "told-heading") { Heading("THINGS YOU TOLD ME") }
        if (ui.told.isEmpty()) {
            item(key = "told-empty") { SText("Nothing yet. When you ask me to remember something, it shows up here.", color = c.inkSoft, modifier = Modifier.padding(horizontal = 4.dp)) }
        }
        items(ui.told, key = { "m${it.id}" }) { MemoryCard(it, ui, actions) }

        item(key = "picked-heading") { Heading("THINGS I PICKED UP") }
        if (ui.picked.isEmpty()) {
            item(key = "picked-empty") { SText("I have not picked anything up on my own.", color = c.inkSoft, modifier = Modifier.padding(horizontal = 4.dp)) }
        } else {
            item(key = "picked-forget") {
                if (ui.confirm == Forget.PickedUp) {
                    ConfirmBox("Forget everything I picked up on my own? The things you told me stay.", "Forget them all", ui.busy, actions)
                } else {
                    TextAction("Forget everything I picked up on my own", actions.onAskForgetPicked, color = c.needs)
                }
            }
        }
        items(ui.picked, key = { "m${it.id}" }) { MemoryCard(it, ui, actions) }

        if (ui.lessons.isNotEmpty()) {
            item(key = "lessons-heading") { Heading("THINGS I'VE LEARNED") }
            items(ui.lessons, key = { "l${it.id}" }) { LessonCard(it, ui, actions) }
        }
    }
}

@Composable
private fun MemoryCard(item: MemoryDto, ui: MemoryUi.Ready, actions: MemoryActions) {
    val c = Spectra.colors
    CardColumn(spacing = 6.dp) {
        val editing = ui.editing?.takeIf { it.id == item.id }
        if (editing != null) {
            SpectraTextField(editing.text, actions.onEdit, label = "What I should remember", singleLine = false, minLines = 2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Cancel", actions.onCancel, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton(if (ui.busy) "Saving" else "Save", actions.onSave, Modifier.weight(1f), enabled = !ui.busy)
            }
        } else {
            SText(item.content)
            val meta = listOfNotNull(item.age.takeIf { it.isNotBlank() }, "May be out of date".takeIf { item.volatile }).joinToString(" · ")
            if (meta.isNotEmpty()) SText(meta, style = Spectra.type.bodySmall, color = c.inkSoft)
            if (ui.confirm == Forget.Memory(item.id)) {
                ConfirmBox("Forget this?", "Forget", ui.busy, actions)
            } else {
                Row {
                    TextAction("Edit", { actions.onStartEdit(item.id) })
                    TextAction("Forget", { actions.onAskForget(item.id) }, color = c.needs)
                }
            }
        }
    }
}

@Composable
private fun LessonCard(item: LessonDto, ui: MemoryUi.Ready, actions: MemoryActions) {
    CardColumn(spacing = 6.dp) {
        SText(item.text)
        if (ui.confirm == Forget.Lesson(item.id)) {
            ConfirmBox("Forget this?", "Forget", ui.busy, actions)
        } else {
            Row { TextAction("Forget", { actions.onAskForgetLesson(item.id) }, color = Spectra.colors.needs) }
        }
    }
}

/** The question replaces the buttons in place, so a forget is always two deliberate taps. */
@Composable
private fun ConfirmBox(prompt: String, confirmLabel: String, busy: Boolean, actions: MemoryActions) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SText(prompt, style = Spectra.type.bodySmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton("Keep", actions.onCancel, Modifier.weight(1f), ButtonKind.Secondary)
            SpectraButton(confirmLabel, actions.onConfirm, Modifier.weight(1f), enabled = !busy)
        }
    }
}
