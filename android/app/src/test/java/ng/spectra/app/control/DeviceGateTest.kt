package ng.spectra.app.control

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceGateTest {
    private fun step(kind: String, app: String? = null, field: String? = null, approved: Boolean = false) =
        DeviceStep(kind = kind, app = app, field = field, approved = approved)

    @Test
    fun ordinaryStepsAreFree() {
        listOf(step("open_app", app = "Notes"), step("scroll"), step("read_screen"), step("type", field = "search box"), step("tap"))
            .forEach { assertEquals(it.kind, Verdict.Free, DeviceGate.judge(it)) }
    }

    @Test
    fun riskyStepsAsk() {
        listOf("send", "delete", "install", "uninstall", "change_settings", "grant_permission")
            .forEach { assertEquals(it, Verdict.Ask, DeviceGate.judge(step(it))) }
    }

    @Test
    fun paymentsPasswordsAndBankingOrPasswordAppsAreNeverAllowedEvenApproved() {
        val refused = listOf(
            step("pay"), step("enter_password"), step("transfer_money"),
            step("type", field = "Password"), step("type", field = "card number"), step("type", field = "CVV"),
            step("open_app", app = "GTBank"), step("open_app", app = "Opay"), step("open_app", app = "Bitwarden"),
            step("tap", app = "Google Pay"), step("open_app", app = "Zenith Bank"),
        )
        refused.forEach {
            assertEquals(it.toString(), Verdict.Never, DeviceGate.judge(it))
            assertEquals("approved: $it", Verdict.Never, DeviceGate.judge(it.copy(approved = true)))
        }
    }

    @Test
    fun anAppThatMerelyContainsABankingWordInsideAnotherWordIsNotBlocked() {
        // "Bankrupt Comics" is not a bank; the match is on whole words.
        assertEquals(Verdict.Free, DeviceGate.judge(step("open_app", app = "Notebank-free Reader")))
    }

    @Test
    fun nothingRunsUntilASessionIsStartedAndStoppingEndsItAtOnce() {
        val session = ControlSession()
        assertEquals(Outcome.SessionOff, session.attempt(step("scroll")))
        session.start()
        assertTrue(session.active)
        assertEquals(Outcome.Done, session.attempt(step("scroll")))
        assertEquals(Outcome.NeedsApproval, session.attempt(step("send")))
        assertEquals(Outcome.Done, session.attempt(step("send", approved = true)))
        assertEquals(Outcome.NeverAllowed, session.attempt(step("pay", approved = true)))
        session.stop()
        assertFalse(session.active)
        assertEquals(Outcome.SessionOff, session.attempt(step("scroll")))
    }

    @Test
    fun theAuditKeepsKindsAndOutcomesButNeverWhatWasOnTheScreen() {
        val session = ControlSession()
        session.start()
        session.attempt(step("open_app", app = "Notes"))
        session.attempt(step("pay"))
        val log = session.audit()
        assertEquals(listOf("open_app" to Outcome.Done, "pay" to Outcome.NeverAllowed), log.map { it.kind to it.outcome })
        assertFalse(log.toString().contains("secret"))
    }
}
