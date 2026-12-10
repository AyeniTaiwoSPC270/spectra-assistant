package ng.spectra.app.ui.study

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import ng.spectra.app.data.StudyCourseDto
import ng.spectra.app.data.StudyResponse
import ng.spectra.app.data.StudySlotDto
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ChoiceChip
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

data class StudyActions(
    val onRetry: () -> Unit = {},
    val onAddCourse: (code: String, title: String) -> Unit = { _, _ -> },
    val onAddExam: (course: String, date: String) -> Unit = { _, _ -> },
    val onAddSlot: (course: String?, weekday: Int, startHour: Int, endHour: Int) -> Unit = { _, _, _, _ -> },
    val onAskForget: (String) -> Unit = {},
    val onCancelForget: () -> Unit = {},
    val onConfirmForget: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

private val Days = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

fun courseLine(course: StudyCourseDto) = if (course.title.isNullOrBlank()) course.code else "${course.code} · ${course.title}"

fun slotLine(slot: StudySlotDto) = "${Days.getOrElse(slot.weekday) { "?" }} ${slot.startHour}:00 to ${slot.endHour}:00"

fun flashcardsLine(count: Int) = "$count flashcard${if (count == 1) "" else "s"} due"

private val SessionTime = DateTimeFormatter.ofPattern("EEE d MMM, HH:mm")

private fun sessionLine(course: String, start: Long) = "${SessionTime.format(Instant.ofEpochMilli(start).atZone(ZoneId.systemDefault()))} · $course"

/** The Study area: his courses, exam dates and lectures, and the week she has planned around them. */
@Composable
fun StudyScreen(ui: StudyUi, actions: StudyActions, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar("Study", CharState.Idle, null)
            when (ui) {
                StudyUi.Loading -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Spectre(CharState.Thinking, 96.dp)
                    SText("Opening your study area", Modifier.padding(top = 12.dp), color = c.inkSoft)
                }
                is StudyUi.Unreachable -> EmptyState("No signal", ui.message, state = CharState.Oops) { SpectraButton("Try again", actions.onRetry) }
                is StudyUi.Ready -> StudyList(ui, actions)
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun StudyList(ui: StudyUi.Ready, actions: StudyActions) {
    val c = Spectra.colors
    val data = ui.data
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "intro") {
            SText(
                "Tell her in chat, send a photo or file of your timetable, or add things here. It is all yours, it stays on your server, and you can remove any of it.",
                style = Spectra.type.bodySmall,
                color = c.inkSoft,
            )
        }
        ui.error?.let { message ->
            item(key = "error") {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spectre(CharState.Oops, 32.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                    TextAction("Dismiss", actions.onDismiss)
                }
            }
        }
        if (data.courses.isEmpty() && data.slots.isEmpty()) {
            item(key = "empty") { EmptyState("Nothing stored yet", "Add a course below, or tell her your courses and exam dates in chat.", state = CharState.Idle) }
        }
        if (data.plan.isNotEmpty() || data.dueCards > 0) {
            item(key = "plan") {
                CardColumn(spacing = 6.dp) {
                    SText("Coming up", style = Spectra.type.heading)
                    data.plan.take(6).forEach { SText(sessionLine(it.course, it.start), style = Spectra.type.body) }
                    if (data.dueCards > 0) SText(flashcardsLine(data.dueCards), style = Spectra.type.bodySmall, color = c.inkSoft)
                }
            }
        }
        items(data.courses, key = { it.code }) { course -> CourseCard(course, data, ui.confirmForget == course.code, ui.busy, actions) }
        val loose = data.slots.filter { it.course == null }
        if (loose.isNotEmpty()) {
            item(key = "loose") {
                CardColumn(spacing = 4.dp) {
                    SText("Lectures not tied to a course", style = Spectra.type.heading)
                    loose.forEach { SText(slotLine(it), style = Spectra.type.body) }
                }
            }
        }
        item(key = "add-course") { AddCourse(ui.busy, actions) }
        if (data.courses.isNotEmpty()) {
            item(key = "add-exam") { AddExam(data.courses, ui.busy, actions) }
            item(key = "add-slot") { AddSlot(data.courses, ui.busy, actions) }
        }
    }
}

@Composable
private fun CourseCard(course: StudyCourseDto, data: StudyResponse, confirming: Boolean, busy: Boolean, actions: StudyActions) {
    val c = Spectra.colors
    CardColumn(spacing = 6.dp) {
        SText(courseLine(course), style = Spectra.type.heading)
        data.exams.filter { it.course == course.code }.forEach { SText("Exam ${it.date}", style = Spectra.type.body) }
        data.slots.filter { it.course == course.code }.forEach { SText(slotLine(it), style = Spectra.type.bodySmall, color = c.inkSoft) }
        if (confirming) {
            SText("Forget ${course.code} and its exams and lectures? This can't be undone.", style = Spectra.type.bodySmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpectraButton("Keep it", actions.onCancelForget, Modifier.weight(1f), ButtonKind.Secondary)
                SpectraButton("Forget it", actions.onConfirmForget, Modifier.weight(1f), enabled = !busy)
            }
        } else {
            TextAction("Forget", { actions.onAskForget(course.code) }, Modifier.semantics { contentDescription = "Forget ${course.code}" }, color = c.needs)
        }
    }
}

@Composable
private fun AddCourse(busy: Boolean, actions: StudyActions) {
    var code by rememberSaveable { mutableStateOf("") }
    var title by rememberSaveable { mutableStateOf("") }
    CardColumn(spacing = 10.dp) {
        SText("Add a course", style = Spectra.type.heading)
        SpectraTextField(code, { code = it }, "Course code", placeholder = "MTH 301")
        SpectraTextField(title, { title = it }, "Course name", placeholder = "Optional")
        SpectraButton(
            "Add course",
            {
                actions.onAddCourse(code, title)
                code = ""
                title = ""
            },
            Modifier.fillMaxWidth(),
            enabled = !busy && code.isNotBlank(),
        )
    }
}

@Composable
private fun CoursePicker(courses: List<StudyCourseDto>, chosen: String?, onChoose: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        courses.forEach { ChoiceChip(it.code, chosen == it.code, { onChoose(it.code) }) }
    }
}

@Composable
private fun AddExam(courses: List<StudyCourseDto>, busy: Boolean, actions: StudyActions) {
    var course by rememberSaveable { mutableStateOf<String?>(null) }
    var date by rememberSaveable { mutableStateOf("") }
    CardColumn(spacing = 10.dp) {
        SText("Add an exam date", style = Spectra.type.heading)
        CoursePicker(courses, course) { course = it }
        SpectraTextField(date, { date = it }, "Exam date", placeholder = "2027-01-14")
        SpectraButton(
            "Add exam",
            {
                course?.let { actions.onAddExam(it, date) }
                date = ""
            },
            Modifier.fillMaxWidth(),
            enabled = !busy && course != null && date.isNotBlank(),
        )
    }
}

@Composable
private fun AddSlot(courses: List<StudyCourseDto>, busy: Boolean, actions: StudyActions) {
    var course by rememberSaveable { mutableStateOf<String?>(null) }
    var weekday by rememberSaveable { mutableStateOf(1) }
    var start by rememberSaveable { mutableStateOf("") }
    var end by rememberSaveable { mutableStateOf("") }
    CardColumn(spacing = 10.dp) {
        SText("Add a lecture", style = Spectra.type.heading)
        CoursePicker(courses, course) { course = it }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Days.forEachIndexed { index, name -> ChoiceChip(name.take(3), weekday == index, { weekday = index }) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraTextField(start, { start = it.filter(Char::isDigit).take(2) }, "Starts at hour", Modifier.weight(1f), placeholder = "8", keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
            SpectraTextField(end, { end = it.filter(Char::isDigit).take(2) }, "Ends at hour", Modifier.weight(1f), placeholder = "10", keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
        }
        SpectraButton(
            "Add lecture",
            {
                actions.onAddSlot(course, weekday, start.toIntOrNull() ?: -1, end.toIntOrNull() ?: -1)
                start = ""
                end = ""
            },
            Modifier.fillMaxWidth(),
            enabled = !busy && course != null && start.isNotBlank() && end.isNotBlank(),
        )
    }
}
