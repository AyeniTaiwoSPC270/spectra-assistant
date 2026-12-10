package ng.spectra.app.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PreferencesTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun stores(): List<Preferences> {
        context.getSharedPreferences("spectra_prefs", Context.MODE_PRIVATE).edit().clear().commit()
        return listOf(InMemoryPreferences(), SharedPreferencesStore(context))
    }

    @Test
    fun everythingStartsAtItsSafeDefault() {
        for (prefs in stores()) {
            assertEquals(VoiceMode.Tap, prefs.voiceMode)
            assertFalse(prefs.speakReplies)
            assertTrue(prefs.plansFirst)
            assertTrue(prefs.listenForUpdates)
            assertEquals(0L, prefs.lastNoticeId)
            assertTrue("every phone power starts off", Power.entries.none { prefs.powerOn(it) })
        }
    }

    @Test
    fun eachValueIsKeptOnceSet() {
        for (prefs in stores()) {
            prefs.voiceMode = VoiceMode.Live
            prefs.speakReplies = true
            prefs.plansFirst = false
            prefs.listenForUpdates = false
            prefs.lastNoticeId = 42
            prefs.setPower(Power.Calendar, true)
            prefs.setPower(Power.Alarms, true)
            prefs.setPower(Power.Alarms, false)
            assertEquals(VoiceMode.Live, prefs.voiceMode)
            assertTrue(prefs.speakReplies)
            assertFalse(prefs.plansFirst)
            assertFalse(prefs.listenForUpdates)
            assertEquals(42L, prefs.lastNoticeId)
            assertTrue(prefs.powerOn(Power.Calendar))
            assertFalse(prefs.powerOn(Power.Alarms))
            assertFalse(prefs.powerOn(Power.Contacts))
        }
    }

    @Test
    fun theStoredChoicesSurviveANewInstance() {
        context.getSharedPreferences("spectra_prefs", Context.MODE_PRIVATE).edit().clear().commit()
        val first = SharedPreferencesStore(context)
        first.voiceMode = VoiceMode.Live
        first.setPower(Power.Contacts, true)
        val second = SharedPreferencesStore(context)
        assertEquals(VoiceMode.Live, second.voiceMode)
        assertTrue(second.powerOn(Power.Contacts))
    }

    @Test
    fun anUnknownStoredVoiceModeFallsBackToTap() {
        context.getSharedPreferences("spectra_prefs", Context.MODE_PRIVATE).edit().putString("voice_mode", "Telepathy").commit()
        assertEquals(VoiceMode.Tap, SharedPreferencesStore(context).voiceMode)
    }

    @Test
    fun powersAreNamedTheWayTheServerNamesThem() {
        assertEquals(Power.Calendar, Power.forCapability("calendar"))
        assertEquals(Power.Texts, Power.forCapability("text_draft"))
        assertNull(Power.forCapability("camera"))
        assertEquals(Power.Control, Power.forCapability("control"))
        assertEquals(listOf("calendar", "contacts", "notifications", "alarm", "text_draft", "control"), Power.entries.map { it.key })
    }
}
