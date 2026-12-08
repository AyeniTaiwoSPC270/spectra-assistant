package ng.spectra.app.ui

import androidx.compose.runtime.saveable.SaverScope
import ng.spectra.app.ui.components.TeammateModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OverlayTest {
    private val scope = SaverScope { true }

    private fun roundTrip(overlay: Overlay?): Overlay? {
        val saved = with(OverlaySaver) { scope.save(overlay) }
        return OverlaySaver.restore(saved!!)
    }

    private val trip = ChatTarget("7", "#trip", TeammateModel("ada", 1, 2))

    @Test
    fun everyOverlayComesBackAsItWas() {
        val all = listOf(
            Overlay.Work, Overlay.Brief, Overlay.Memory, Overlay.PhoneLog, Overlay.Control, Overlay.Apps,
            Overlay.Library, Overlay.Feed, Overlay.Computer, Overlay.Routines, Overlay.Agent, Overlay.Code, Overlay.CodeSession(31),
            Overlay.Run(42), Overlay.Run(42, Overlay.Work), Overlay.Run(9, Overlay.Chat(trip)),
            Overlay.Run(5, Overlay.Feed), Overlay.Run(6, Overlay.Routines), Overlay.Run(7, Overlay.Library),
            Overlay.Chat(trip), Overlay.Chat(ChatTarget("7", "#plain", null)),
        )
        for (overlay in all) assertEquals(overlay.toString(), overlay, roundTrip(overlay))
    }

    @Test
    fun noOverlaySavesNothingWhichIsWhatRestoringNoOverlayNeeds() {
        // listSaver saves an empty list as null, and null is also the starting value, so nothing is lost.
        assertNull(with(OverlaySaver) { scope.save(null) })
    }

    @Test
    fun anUnknownOrDamagedValueBecomesNoOverlayInsteadOfACrash() {
        assertNull(OverlaySaver.restore(listOf<Any>("nonsense")))
        assertNull(OverlaySaver.restore(listOf<Any>("run")))
        assertNull(OverlaySaver.restore(listOf<Any>("run", "not a number", "")))
        assertNull(OverlaySaver.restore(listOf<Any>("chat", "7")))
        assertNull(OverlaySaver.restore(listOf<Any>(3, 4)))
    }

    @Test
    fun aTaskRemembersWhereItWasOpenedFromAndOnlyThere() {
        val fromChat = Overlay.Run(5, Overlay.Chat(trip))
        assertEquals(Overlay.Chat(trip), (roundTrip(fromChat) as Overlay.Run).back)
        assertNull((roundTrip(Overlay.Run(5)) as Overlay.Run).back)
        assertEquals(Overlay.Work, (roundTrip(Overlay.Run(5, Overlay.Work)) as Overlay.Run).back)
    }
}
