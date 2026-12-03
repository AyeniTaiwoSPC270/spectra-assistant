package ng.spectra.app.ui.me

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Power
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.ThemeMode
import ng.spectra.app.data.VoiceMode
import ng.spectra.app.phone.PhoneActivityLog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.atomic.AtomicBoolean

@OptIn(ExperimentalCoroutinesApi::class)
class MeViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel 8")

    private class Rig(
        val prefs: InMemoryPreferences,
        val sessions: SessionManager,
        val permissions: FakePermissions,
        val log: PhoneActivityLog,
        val link: FakeLinkSwitch,
        val notifications: AtomicBoolean,
        val vm: MeViewModel,
    )

    private fun rig(granted: Set<Power> = setOf(Power.Alarms, Power.Texts), notifications: Boolean = true): Rig {
        val prefs = InMemoryPreferences()
        val sessions = SessionManager(InMemoryTokenStore().also { it.save(session) })
        val permissions = FakePermissions(granted)
        val log = PhoneActivityLog(null, { 1_000L })
        val link = FakeLinkSwitch()
        val flag = AtomicBoolean(notifications)
        val vm = MeViewModel(prefs, sessions, permissions, log, link) { flag.get() }
        return Rig(prefs, sessions, permissions, log, link, flag, vm)
    }

    @Test
    fun theStateMirrorsThePreferencesAndThePairing() {
        val r = rig()
        val state = r.vm.state.value
        assertEquals(VoiceMode.Tap, state.voiceMode)
        assertFalse(state.speakReplies)
        assertTrue(state.plansFirst)
        assertTrue(state.listen)
        assertTrue(state.notificationsAllowed)
        assertEquals("Pixel 8", state.deviceName)
        assertEquals("http://100.98.84.88", state.server)
        assertFalse(state.confirmUnpair)
        assertEquals(Power.entries, state.powers.map { it.power })
        assertTrue("every power starts off", state.powers.none { it.on })
        assertEquals(List(Power.entries.size) { "Off" }, state.powers.map { it.status })
    }

    @Test
    fun eachSettingIsWrittenThroughAndTheStateFollows() {
        val r = rig()
        r.vm.setVoiceMode(VoiceMode.Live)
        r.vm.setSpeakReplies(true)
        r.vm.setPlansFirst(false)
        assertEquals(VoiceMode.Live, r.prefs.voiceMode)
        assertTrue(r.prefs.speakReplies)
        assertFalse(r.prefs.plansFirst)
        val state = r.vm.state.value
        assertEquals(VoiceMode.Live, state.voiceMode)
        assertTrue(state.speakReplies)
        assertFalse(state.plansFirst)
    }

    @Test
    fun theThemeFollowsThePhoneUntilChosenAndIsWrittenThrough() {
        val r = rig()
        assertEquals(ThemeMode.System, r.vm.state.value.theme)
        r.vm.setTheme(ThemeMode.Light)
        assertEquals(ThemeMode.Light, r.prefs.themeMode)
        assertEquals(ThemeMode.Light, r.prefs.themeFlow.value)
        assertEquals(ThemeMode.Light, r.vm.state.value.theme)
        r.vm.setTheme(ThemeMode.System)
        assertEquals(ThemeMode.System, r.prefs.themeFlow.value)
    }

    @Test
    fun theListenSwitchAlsoStartsAndStopsTheConnection() {
        val r = rig()
        r.vm.setListen(false)
        r.vm.setListen(true)
        assertEquals(listOf(false, true), r.link.applied)
        assertTrue(r.prefs.listenForUpdates)
        assertTrue(r.vm.state.value.listen)
    }

    /** Starts collecting what the screen is asked to do. A shared flow with nobody listening drops its asks, so this runs the collector first. */
    private fun TestScope.collectNeeds(vm: MeViewModel): MutableList<Need> {
        val asked = mutableListOf<Need>()
        backgroundScope.launch { vm.needs.collect { asked += it } }
        runCurrent()
        return asked
    }

    @Test
    fun aPowerWhoseAndroidPermissionIsMissingIsOnButAsksForIt() = runTest {
        val r = rig()
        val asked = collectNeeds(r.vm)
        r.vm.setPower(Power.Calendar, true)
        runCurrent()
        assertEquals(listOf<Need>(Need.Permission(Power.Calendar)), asked)
        val row = r.vm.state.value.powers.first { it.power == Power.Calendar }
        assertTrue(row.on)
        assertTrue(row.blocked)
        assertEquals("On, needs Calendar permission", row.status)
    }

    @Test
    fun aPowerThatIsPermittedAsksForNothing() = runTest {
        val r = rig(granted = setOf(Power.Calendar, Power.Alarms))
        val asked = collectNeeds(r.vm)
        r.vm.setPower(Power.Calendar, true)
        r.vm.setPower(Power.Alarms, true)
        runCurrent()
        assertTrue(asked.isEmpty())
        val rows = r.vm.state.value.powers.associateBy { it.power }
        assertEquals("On", rows.getValue(Power.Calendar).status)
        assertEquals("On", rows.getValue(Power.Alarms).status)
        assertFalse(rows.getValue(Power.Calendar).blocked)
    }

    @Test
    fun notificationsWithoutListenerAccessSendsHimToSettings() = runTest {
        val r = rig()
        val asked = collectNeeds(r.vm)
        r.vm.setPower(Power.Notifications, true)
        runCurrent()
        assertEquals(listOf<Need>(Need.ListenerAccess), asked)
        assertEquals("On, needs Notification access", r.vm.state.value.powers.first { it.power == Power.Notifications }.status)
    }

    @Test
    fun switchingAPowerOffAsksForNothingAndReadsOff() = runTest {
        val r = rig()
        val asked = collectNeeds(r.vm)
        r.vm.setPower(Power.Contacts, true)
        runCurrent()
        assertEquals("switching it on did ask", 1, asked.size)
        asked.clear()
        r.vm.setPower(Power.Contacts, false)
        runCurrent()
        assertTrue(asked.isEmpty())
        assertEquals("Off", r.vm.state.value.powers.first { it.power == Power.Contacts }.status)
    }

    @Test
    fun theFixButtonAsksAgainOnlyWhileSomethingIsMissing() = runTest {
        val r = rig()
        val asked = collectNeeds(r.vm)
        r.vm.setPower(Power.Contacts, true)
        runCurrent()
        asked.clear()
        r.vm.fix(Power.Contacts)
        runCurrent()
        assertEquals(listOf<Need>(Need.Permission(Power.Contacts)), asked)
        r.permissions.granted += Power.Contacts
        asked.clear()
        r.vm.fix(Power.Contacts)
        runCurrent()
        assertTrue(asked.isEmpty())
    }

    @Test
    fun refreshReadsThePermissionsAndNotificationsAgain() {
        val r = rig(notifications = false)
        r.vm.setPower(Power.Calendar, true)
        assertFalse(r.vm.state.value.notificationsAllowed)
        assertEquals("On, needs Calendar permission", r.vm.state.value.powers.first { it.power == Power.Calendar }.status)
        r.permissions.granted += Power.Calendar
        r.notifications.set(true)
        r.vm.refresh()
        assertTrue(r.vm.state.value.notificationsAllowed)
        assertEquals("On", r.vm.state.value.powers.first { it.power == Power.Calendar }.status)
    }

    @Test
    fun theRecentListComesFromTheLogAndCanBeCleared() {
        val r = rig()
        r.log.record(Power.Calendar, "answered")
        r.log.record(Power.Contacts, "denied")
        r.vm.refresh()
        assertEquals(listOf(Power.Contacts to "denied", Power.Calendar to "answered"), r.vm.state.value.recent.map { it.power to it.outcome })
        r.vm.clearLog()
        assertTrue(r.vm.state.value.recent.isEmpty())
    }

    @Test
    fun unpairingAsksFirstAndCancelLeavesEverythingAlone() {
        val r = rig()
        r.vm.askUnpair()
        assertTrue(r.vm.state.value.confirmUnpair)
        r.vm.cancelUnpair()
        assertFalse(r.vm.state.value.confirmUnpair)
        assertEquals(session, r.sessions.session.value)
        assertEquals(0, r.link.stopped)
    }

    @Test
    fun confirmingTheUnpairForgetsThePhoneButKeepsHerChoiceToListen() {
        val r = rig()
        r.vm.setPower(Power.Alarms, true)
        r.log.record(Power.Alarms, "answered")
        r.vm.askUnpair()
        r.vm.confirmUnpair()
        assertNull(r.sessions.session.value)
        assertEquals(1, r.link.stopped)
        assertEquals("the owner's choice to listen is not changed by unpairing", emptyList<Boolean>(), r.link.applied)
        assertTrue(r.prefs.listenForUpdates)
        assertTrue("a later pairing starts with every power off", Power.entries.none { r.prefs.powerOn(it) })
        assertTrue(r.log.entries().isEmpty())
    }
}
