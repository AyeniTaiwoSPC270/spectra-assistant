package ng.spectra.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionManagerTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel 8")

    @Test
    fun startsFromWhatIsStored() {
        val store = InMemoryTokenStore().also { it.save(session) }
        assertEquals(session, SessionManager(store).session.value)
    }

    @Test
    fun startsEmptyWhenNothingIsStored() {
        assertNull(SessionManager(InMemoryTokenStore()).session.value)
    }

    @Test
    fun setKeepsItInTheStoreAndClearForgetsIt() {
        val store = InMemoryTokenStore()
        val manager = SessionManager(store)
        manager.set(session)
        assertEquals(session, manager.session.value)
        assertEquals(session, store.load())
        manager.clear()
        assertNull(manager.session.value)
        assertNull(store.load())
    }

    @Test
    fun theSessionNeverPrintsItsToken() {
        assertEquals(false, session.toString().contains("spd_"))
    }
}
