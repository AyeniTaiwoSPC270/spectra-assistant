package ng.spectra.app.link

import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkControllerTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private var starts = 0
    private var stops = 0

    private fun controller(paired: Boolean = true, listen: Boolean = true, allowed: Boolean = true, prefs: InMemoryPreferences = InMemoryPreferences()): LinkController {
        prefs.listenForUpdates = listen
        val store = InMemoryTokenStore().also { if (paired) it.save(session) }
        return LinkController(SessionManager(store), prefs, { allowed }, { starts += 1 }, { stops += 1 })
    }

    @Test
    fun itRunsOnlyForAPairedPhoneWithTheSwitchOnAndNotificationsAllowed() {
        assertTrue(controller().shouldRun())
        assertFalse(controller(paired = false).shouldRun())
        assertFalse(controller(listen = false).shouldRun())
        assertFalse(controller(allowed = false).shouldRun())
    }

    @Test
    fun ensureRunningStartsOnlyWhenItShould() {
        controller().ensureRunning()
        assertEquals(1, starts)
        controller(paired = false).ensureRunning()
        controller(listen = false).ensureRunning()
        controller(allowed = false).ensureRunning()
        assertEquals(1, starts)
    }

    @Test
    fun theOwnersSwitchIsKeptAndStartsOrStopsTheConnection() {
        val prefs = InMemoryPreferences()
        val controller = controller(prefs = prefs)
        controller.apply(false)
        assertFalse(prefs.listenForUpdates)
        assertEquals(1, stops)
        assertEquals(0, starts)
        controller.apply(true)
        assertTrue(prefs.listenForUpdates)
        assertEquals(1, starts)
    }

    @Test
    fun turningItOnWithoutPermissionKeepsTheChoiceButStartsNothing() {
        val prefs = InMemoryPreferences()
        controller(allowed = false, prefs = prefs).apply(true)
        assertTrue(prefs.listenForUpdates)
        assertEquals(0, starts)
    }
}
