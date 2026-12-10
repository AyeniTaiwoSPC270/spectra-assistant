package ng.spectra.app.ui.me

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.data.LessonDto
import ng.spectra.app.data.MemoryCounts
import ng.spectra.app.data.MemoryDto
import ng.spectra.app.data.Power
import ng.spectra.app.data.ProfileDto
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.phone.PhoneActivityLog
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class MeScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { content() }
            }
        }
    }

    private fun row(power: Power, on: Boolean, blocked: Boolean = false) =
        MeViewModel.PowerRow(power, on, status = if (!on) "Off" else if (blocked) "On, needs ${power.needs}" else "On", blocked = blocked)

    private val me = MeViewModel.State(
        voiceMode = VoiceMode.Live,
        speakReplies = true,
        plansFirst = true,
        listen = true,
        notificationsAllowed = true,
        powers = listOf(
            row(Power.Calendar, on = true, blocked = true),
            row(Power.Contacts, on = false),
            row(Power.Notifications, on = false),
            row(Power.Alarms, on = true),
            row(Power.Texts, on = true),
        ),
        recent = emptyList(),
        deviceName = "Pixel 8",
        server = "http://100.98.84.88",
    )

    // ---- the Me tab ----

    @Test
    fun meFromTheTop() {
        show(false) { MeScreen(me, "2 things you told her, 5 she picked up on her own.", MeActions(), advanced = true) }
        compose.onRoot().captureRoboImage("build/shots/me-top-light.png")
    }

    @Test
    fun meFromTheBottomAskingToUnpairInTheDark() {
        show(true) { MeScreen(me.copy(confirmUnpair = true, notificationsAllowed = false), "She is not holding on to anything about you yet.", MeActions(), advanced = true) }
        compose.onNodeWithText("Keep it paired").performScrollTo()
        compose.onRoot().captureRoboImage("build/shots/me-bottom-dark.png")
    }

    @Test
    fun everySwitchIsAToggleThatReadsOnOrOffAndCallsBack() {
        val seen = mutableListOf<String>()
        show(false) {
            MeScreen(
                me,
                "memory",
                MeActions(
                    onSpeakReplies = { seen += "speak $it" },
                    onPlansFirst = { seen += "plans $it" },
                    onListen = { seen += "listen $it" },
                    onPower = { power, on -> seen += "${power.key} $on" },
                ),
                advanced = true,
            )
        }
        // Voice (1) + Updates (1) + Tasks (1) + five powers.
        assertEquals(8, compose.onAllNodes(isToggleable()).fetchSemanticsNodes().size)
        compose.onNodeWithText("Read her replies aloud").assertIsOn()
        compose.onNodeWithText("Your contacts").performScrollTo().assertIsOff()
        compose.onNodeWithText("Your calendar").performScrollTo().assertIsOn()
        // The screen has grown, so the first switch has scrolled out of view by now.
        compose.onNodeWithText("Read her replies aloud").performScrollTo().performClick()
        compose.onNodeWithText("Show me the plan before a task starts").performScrollTo().performClick()
        compose.onNodeWithText("Let her message me first").performScrollTo().performClick()
        compose.onNodeWithText("Your contacts").performScrollTo().performClick()
        compose.onNodeWithText("Your calendar").performScrollTo().performClick()
        assertEquals(listOf("speak false", "plans false", "listen false", "contacts true", "calendar false"), seen)
    }

    @Test
    fun aPowerMissingItsPermissionSaysSoInWordsAndOffersToFixIt() {
        val seen = mutableListOf<Power>()
        show(false) { MeScreen(me, "memory", MeActions(onFix = { seen += it }), advanced = true) }
        compose.onNodeWithText("On, needs Calendar permission").performScrollTo()
        compose.onAllNodesWithText("Fix").fetchSemanticsNodes().also { assertEquals(1, it.size) }
        compose.onNodeWithText("Fix").performScrollTo().performClick()
        assertEquals(listOf(Power.Calendar), seen)
    }

    @Test
    fun theVoiceChoiceCallsBackAndTheExplanationFollowsTheMode() {
        val seen = mutableListOf<VoiceMode>()
        show(false) { MeScreen(me.copy(voiceMode = VoiceMode.Tap), "memory", MeActions(onVoiceMode = { seen += it })) }
        compose.onNodeWithText("Tap the mic and speak. Your words land in the message box for you to check; nothing is sent until you send it.").assertExists()
        compose.onNodeWithText("Live").performClick()
        assertEquals(listOf(VoiceMode.Live), seen)
    }

    @Test
    fun unpairingAsksFirstThenCallsBack() {
        val seen = mutableListOf<String>()
        show(false) { MeScreen(me.copy(confirmUnpair = true), "memory", MeActions(onCancelUnpair = { seen += "keep" }, onConfirmUnpair = { seen += "unpair" }), advanced = true) }
        compose.onNodeWithText("Keep it paired").performScrollTo().performClick()
        compose.onNodeWithText("Unpair").performScrollTo().performClick()
        assertEquals(listOf("keep", "unpair"), seen)
    }

    // ---- what she remembers ----

    private fun told(id: Long, text: String, age: String) = MemoryDto(id, text, source = "owner_told", age = age)
    private fun picked(id: Long, text: String, age: String, volatile: Boolean = false) = MemoryDto(id, text, source = "auto", age = age, volatile = volatile)

    private val remembered = MemoryUi.Ready(
        profile = listOf(ProfileDto(1, "Lives in Lagos")),
        told = listOf(told(10, "My sister is Ada", "2 days ago"), told(12, "Allergic to peanuts", "last month")),
        picked = listOf(picked(11, "Prefers short answers", "today"), picked(13, "Is travelling this week", "yesterday", volatile = true)),
        lessons = listOf(LessonDto(5, "preference", "Keep emails to three lines")),
        counts = MemoryCounts(2, 2),
    )

    @Test
    fun memoryAskingBeforeForgettingEverythingPickedUp() {
        show(false) { MemoryScreen(remembered.copy(confirm = Forget.PickedUp), MemoryActions()) }
        compose.onNodeWithText("Forget them all").performScrollTo()
        compose.onRoot().captureRoboImage("build/shots/memory-confirm-light.png")
    }

    @Test
    fun memoryEditingOneThingInTheDark() {
        show(true) { MemoryScreen(remembered.copy(editing = Editing(10, "My sister is Adaeze, and she lives in Abuja")), MemoryActions()) }
        compose.onRoot().captureRoboImage("build/shots/memory-editing-dark.png")
    }

    @Test
    fun memoryAfterForgettingTellsHimHowMany() {
        show(false) { MemoryScreen(remembered.copy(picked = emptyList(), counts = MemoryCounts(2, 0), notice = "Forgot 2 things I picked up on my own."), MemoryActions()) }
        compose.onRoot().captureRoboImage("build/shots/memory-forgot-light.png")
    }

    @Test
    fun memoryEmptyStatesSpeakInHerVoice() {
        show(false) { MemoryScreen(MemoryUi.Ready(emptyList(), emptyList(), emptyList(), emptyList(), MemoryCounts()), MemoryActions()) }
        compose.onNodeWithText("Nothing yet. When you ask me to remember something, it shows up here.").assertExists()
        compose.onNodeWithText("I have not picked anything up on my own.").assertExists()
    }

    @Test
    fun memoryEditAndForgetCallBackWithTheItem() {
        val seen = mutableListOf<String>()
        val one = remembered.copy(told = listOf(told(10, "My sister is Ada", "2 days ago")), picked = emptyList(), lessons = emptyList(), profile = emptyList())
        show(false) { MemoryScreen(one, MemoryActions(onStartEdit = { seen += "edit $it" }, onAskForget = { seen += "ask $it" })) }
        compose.onNodeWithText("Edit").performClick()
        compose.onNodeWithText("Forget").performClick()
        assertEquals(listOf("edit 10", "ask 10"), seen)
    }

    @Test
    fun theForgetQuestionReplacesTheButtonsAndKeepOrForgetCallBack() {
        val seen = mutableListOf<String>()
        val one = remembered.copy(told = listOf(told(10, "My sister is Ada", "2 days ago")), picked = emptyList(), lessons = emptyList(), profile = emptyList(), confirm = Forget.Memory(10))
        show(false) { MemoryScreen(one, MemoryActions(onCancel = { seen += "keep" }, onConfirm = { seen += "forget" })) }
        compose.onNodeWithText("Edit").assertDoesNotExist()
        compose.onNodeWithText("Forget this?").assertExists()
        compose.onNodeWithText("Keep").performClick()
        compose.onNodeWithText("Forget").performClick()
        assertEquals(listOf("keep", "forget"), seen)
    }

    @Test
    fun aMemoryAndALessonWithTheSameIdDoNotClashInTheList() {
        // Separate tables hand out ids independently, so id 5 can be both. The list keys must keep them apart.
        val clash = remembered.copy(told = listOf(told(5, "A told thing", "today")), picked = emptyList(), lessons = listOf(LessonDto(5, "preference", "A learned thing")))
        show(false) { MemoryScreen(clash, MemoryActions()) }
        compose.onNodeWithText("A told thing").assertExists()
        compose.onNodeWithText("A learned thing").performScrollTo().assertExists()
    }

    // ---- what she asked the phone ----

    private val now = 1_796_300_000_000L // 2026-12-03T12:13:20Z

    @Test
    fun theLogListsPowersOutcomesAndTimes() {
        val entries = listOf(
            PhoneActivityLog.Entry(1_796_289_240_000L, Power.Calendar, "answered"), // 09:14 the same day
            PhoneActivityLog.Entry(1_796_289_000_000L, Power.Contacts, "denied"),
            PhoneActivityLog.Entry(1_796_200_000_000L, Power.Notifications, "failed"), // the day before
        )
        show(false) { PhoneLogScreen(entries, {}, {}, zone = ZoneId.of("UTC"), now = now) }
        compose.onNodeWithText("Answered · 09:14").assertExists()
        compose.onNodeWithText("Refused · 09:10").assertExists()
        compose.onNodeWithText("Could not do it · 2 Dec, 08:26").assertExists()
        compose.onRoot().captureRoboImage("build/shots/phonelog-light.png")
    }

    @Test
    fun theLogIsEmptyAtFirstAndClearCallsBack() {
        val seen = mutableListOf<String>()
        show(false) { PhoneLogScreen(listOf(PhoneActivityLog.Entry(1_796_289_240_000L, Power.Alarms, "answered")), {}, { seen += "clear" }, zone = ZoneId.of("UTC"), now = now) }
        compose.onNodeWithText("Clear this list").performScrollTo().performClick()
        assertEquals(listOf("clear"), seen)
    }
}
