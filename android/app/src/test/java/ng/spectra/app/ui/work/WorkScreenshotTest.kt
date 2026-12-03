package ng.spectra.app.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.data.RunActionDto
import ng.spectra.app.data.RunCardDto
import ng.spectra.app.data.RunDto
import ng.spectra.app.data.RunDetailResponse
import ng.spectra.app.data.StepDto
import ng.spectra.app.data.TimelineEntryDto
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDateTime
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class WorkScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val zone = ZoneId.of("Africa/Lagos")
    private fun at(day: Int, hour: Int, minute: Int = 0) = LocalDateTime.of(2026, 12, day, hour, minute).atZone(zone).toInstant().toEpochMilli()

    private val plan = ApprovalDto("plan", 7, 7, "Plan for: Plan the trip to Abuja", "A short trip, booked last.\n\n1. Search flights\n2. Compare hotels\n3. Hand the booking to you")
    private val action = ApprovalDto("action", 4, 9, "Send a message", "post_message to Ada: Running late, start without me.", "send_message")
    private val message = ApprovalDto("message", 2, null, "Send an email", "To ada@example.com: Re: Invoice\nPaid today, thank you.", "send_email")

    private val working = RunCardDto(9, "Research suppliers and compare prices", "running", stepsDone = 1, stepsTotal = 3, current = "Compare")
    private val stuck = RunCardDto(11, "Book the venue", "failed", stepsDone = 1, stepsTotal = 2)

    private fun ready(needs: List<ApprovalDto> = listOf(plan, action, message), running: List<RunCardDto> = listOf(working), offline: Boolean = false, error: String? = null) =
        WorkUi.Ready(
            needs = needs,
            running = running,
            all = running.associateBy { it.id },
            groups = TimelineGrouper.group(
                listOf(
                    TimelineEntryDto(type = "run", id = "run:3", ts = at(3, 2, 10), runId = 3, goal = "Sort the invoices", state = "done", stepsDone = 2, stepsTotal = 2, costUsd = 0.012, summary = "Sorted 12 invoices into three folders."),
                    TimelineEntryDto(type = "notice", id = "notice:5", ts = at(3, 7, 30), kind = "morning_brief", text = "Good morning. Two things need you and one task finished overnight."),
                    TimelineEntryDto(type = "run", id = "run:2", ts = at(2, 15), runId = 2, goal = "Book the venue", state = "failed", stepsDone = 1, stepsTotal = 2),
                ),
                at(3, 8),
                zone,
            ),
            spend = "Spent today: $0.012",
            busy = emptySet(),
            error = error,
            offline = offline,
        )

    private fun show(dark: Boolean, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private fun detail(state: String, planReview: Boolean = false, canChange: Boolean = false, steps: List<StepDto>, result: String? = null, actions: List<RunActionDto> = emptyList(), failure: String? = null) =
        RunDetailUi.Ready(
            run = RunDto(12, "Plan the trip to Abuja", state, "A short trip, booked last.", planReview, false, 0, canChange, steps, 0.012, 0.5, failure, result, 1, 2),
            eventCount = 7,
            waitingOn = actions,
            costLine = Money.runCost(0.012, 0.5),
            canGoAhead = planReview && state == "waiting_approval",
            canChange = canChange,
            canPause = state == "running",
            canResume = state == "paused",
            canStop = state !in setOf("done", "failed", "cancelled"),
            changing = false,
            note = "",
            confirmStop = false,
            busy = false,
            error = null,
        )

    private val waitingSteps = listOf(StepDto(1, "Search flights", "pending"), StepDto(2, "Compare hotels", "pending"), StepDto(3, "Hand the booking to you", "pending"))

    @Test
    fun everythingLight() {
        show(false) { WorkScreen(ready(), WorkActions(), zone = zone) }
        compose.onRoot().captureRoboImage("build/shots/work-light.png")
    }

    @Test
    fun everythingDarkOffline() {
        show(true) { WorkScreen(ready(offline = true, error = "That goal action was already decided."), WorkActions(), zone = zone) }
        compose.onRoot().captureRoboImage("build/shots/work-offline-dark.png")
    }

    @Test
    fun nothingOn() {
        show(false) { WorkScreen(WorkUi.Ready(emptyList(), emptyList(), emptyMap(), emptyList(), "Nothing spent today", emptySet(), null, false), WorkActions(), zone = zone) }
        compose.onRoot().captureRoboImage("build/shots/work-empty.png")
    }

    @Test
    fun aPlanWaitingForAGoAhead() {
        show(false) { RunDetailScreen(detail("waiting_approval", planReview = true, canChange = true, steps = waitingSteps), RunDetailActions()) }
        compose.onRoot().captureRoboImage("build/shots/run-plan-light.png")
    }

    @Test
    fun changingThePlanDark() {
        show(true) { RunDetailScreen((detail("waiting_approval", planReview = true, canChange = true, steps = waitingSteps)).copy(changing = true, note = "Skip the hotels, flights only."), RunDetailActions()) }
        compose.onRoot().captureRoboImage("build/shots/run-change-dark.png")
    }

    @Test
    fun aTaskInTheMiddleOfItsWork() {
        val steps = listOf(StepDto(1, "Search flights", "done", "Found four options"), StepDto(2, "Compare hotels", "active"), StepDto(3, "Hand the booking to you", "pending"))
        show(false) {
            RunDetailScreen(
                detail("running", steps = steps, actions = listOf(RunActionDto(4, "post_message", "send_message", "post_message to Ada: Running late"))),
                RunDetailActions(),
            )
        }
        compose.onRoot().captureRoboImage("build/shots/run-working-light.png")
    }

    @Test
    fun aFinishedTaskWithItsResult() {
        val steps = listOf(StepDto(1, "Search flights", "done", "Found four options"), StepDto(2, "Compare hotels", "done"), StepDto(3, "Hand the booking to you", "done"))
        show(true) { RunDetailScreen(detail("done", steps = steps, result = "Three flights under budget; the 7:10 on Tuesday is cheapest. Booking is handed to you."), RunDetailActions()) }
        compose.onRoot().captureRoboImage("build/shots/run-done-dark.png")
    }

    @Test
    fun newTask() {
        show(false) { Box(Modifier.background(Spectra.colors.ground).padding(24.dp)) { NewTaskCard(NewTaskViewModel.State(open = true, goal = "Find three suppliers and compare prices.", plansFirst = true), {}, {}, {}, {}) } }
        compose.onRoot().captureRoboImage("build/shots/newtask-light.png")
    }

    @Test
    fun newTaskStartingStraightAwayWithAnError() {
        show(true) {
            Box(Modifier.background(Spectra.colors.ground).padding(24.dp)) {
                NewTaskCard(NewTaskViewModel.State(open = true, goal = "Sort the invoices", plansFirst = false, error = "Long-running work is switched off."), {}, {}, {}, {})
            }
        }
        compose.onRoot().captureRoboImage("build/shots/newtask-error-dark.png")
    }

    @Test
    fun theApprovalAndPlanButtonsCallBack() {
        val seen = mutableListOf<String>()
        show(false) {
            WorkScreen(
                ready(needs = listOf(plan, action), running = emptyList()),
                WorkActions(
                    onApprove = { seen += "approve:${it.kind}" },
                    onReject = { seen += "reject:${it.kind}" },
                    onOpenRun = { seen += "open:$it" },
                ),
                zone = zone,
            )
        }
        compose.onNodeWithText("Go ahead").performClick()
        compose.onNodeWithText("Open it").performClick()
        compose.onNodeWithText("Approve").performClick()
        compose.onNodeWithText("Reject").performClick()
        assertEquals(listOf("approve:plan", "open:7", "approve:action", "reject:action"), seen)
    }

    @Test
    fun stoppingAsksFirst() {
        val seen = mutableListOf<String>()
        show(false) {
            RunDetailScreen(
                detail("running", steps = waitingSteps),
                RunDetailActions(onAskStop = { seen += "ask" }, onPause = { seen += "pause" }),
            )
        }
        compose.onNodeWithText("Pause").performClick()
        compose.onNodeWithText("Stop").performClick()
        assertEquals(listOf("pause", "ask"), seen)
    }
}
