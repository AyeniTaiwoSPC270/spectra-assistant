package ng.spectra.app.ui

import androidx.compose.runtime.saveable.SaverScope
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.ui.components.TeammateModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatTargetSaverTest {
    private val scope = SaverScope { true }

    private fun roundTrip(target: ChatTarget?): ChatTarget? {
        val saved = with(ChatTargetSaver) { scope.save(target) } ?: return null
        return ChatTargetSaver.restore(saved)
    }

    @Test
    fun aSavedChatComesBackAsItWas() {
        val chat = ChatTarget("12", "Exam prep", null)
        assertEquals(chat, roundTrip(chat))
        val incognito = ChatTarget("i-abcdef1234", "Incognito", null, incognito = true)
        assertEquals(incognito, roundTrip(incognito))
        val withTeammate = ChatTarget("3", "#trip", TeammateModel("ada", 1, 2))
        assertEquals(withTeammate, roundTrip(withTeammate))
    }

    @Test
    fun theFirstMessageIsNeverSavedSoARestoredScreenCannotSendItAgain() {
        val fresh = ChatTarget("12", "New chat", null, firstMessage = "plan my week")
        assertNull(roundTrip(fresh)?.firstMessage)
        assertEquals("12", roundTrip(fresh)?.channelId)
    }

    @Test
    fun theNewChatScreenSavesNothingAndDamagedValuesBecomeTheNewChatScreen() {
        assertNull(roundTrip(null))
        assertNull(ChatTargetSaver.restore(listOf<Any>("junk")))
        assertNull(ChatTargetSaver.restore(emptyList<Any>()))
    }

    @Test
    fun theSettingsOverlayIsKeptAcrossRotation() {
        val saved = with(OverlaySaver) { scope.save(Overlay.Settings) }
        assertEquals(Overlay.Settings, OverlaySaver.restore(saved!!))
    }

    @Test
    fun theOwnersNameAndGreetingChoiceAreKept() {
        val prefs = InMemoryPreferences()
        assertEquals("", prefs.displayName)
        assertTrue(prefs.personalGreeting)
        prefs.displayName = "Taiwo"
        prefs.personalGreeting = false
        assertEquals("Taiwo", prefs.displayName)
        assertFalse(prefs.personalGreeting)
    }
}
