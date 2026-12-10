package ng.spectra.app.alarm

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import ng.spectra.app.data.AlarmEventGateway
import ng.spectra.app.data.AlarmEventWrite
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeAlarmEvents(var script: MutableList<ApiResult<Unit>>) : AlarmEventGateway {
    val sent = mutableListOf<AlarmEventWrite>()

    override suspend fun alarmEvent(session: Session, write: AlarmEventWrite): ApiResult<Unit> {
        sent += write
        return if (script.isEmpty()) ApiResult.Ok(Unit) else script.removeAt(0)
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class AlarmReporterTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private fun sessions() = SessionManager(InMemoryTokenStore().also { it.save(session) })
    private val flight = Alarm(4, "04:45", Repeat.Once, "Flight", escalate = true)
    private val down = ApiResult.Failed(FailureKind.Unreachable, "no signal")

    @Test
    fun anAlarmNotMarkedMustWakeMeIsNeverReported() = runTest {
        val gateway = FakeAlarmEvents(mutableListOf())
        assertTrue(AlarmReporter(gateway, sessions()).report(flight.copy(escalate = false), "rang", 1L))
        assertEquals(0, gateway.sent.size)
    }

    @Test
    fun aMarkedAlarmIsReportedWithItsLabelAndTime() = runTest {
        val gateway = FakeAlarmEvents(mutableListOf())
        assertTrue(AlarmReporter(gateway, sessions()).report(flight, "rang", 1234L))
        assertEquals(AlarmEventWrite(4, "rang", "Flight", 1234L, true), gateway.sent.single())
    }

    @Test
    fun aReportThatFailsIsTriedAgainAndStopsOnceItGetsThrough() = runTest {
        val gateway = FakeAlarmEvents(mutableListOf(down, down))
        val pauses = mutableListOf<Long>()
        assertTrue(AlarmReporter(gateway, sessions(), pause = { pauses += it }).report(flight, "dismissed", 1L))
        assertEquals(3, gateway.sent.size)
        assertEquals(listOf(1_500L, 3_000L), pauses)
    }

    @Test
    fun itGivesUpAfterTheLastTryAndSaysSo() = runTest {
        val gateway = FakeAlarmEvents(mutableListOf(down, down, down, down))
        assertFalse(AlarmReporter(gateway, sessions(), pause = {}).report(flight, "dismissed", 1L))
        assertEquals(AlarmReporter.ATTEMPTS, gateway.sent.size)
    }

    @Test
    fun aRefusedOrSignedOutReportIsNotRetriedAndAnUnpairedPhoneReportsNothing() = runTest {
        val refused = FakeAlarmEvents(mutableListOf(ApiResult.Failed(FailureKind.Unauthorized, "no")))
        assertFalse(AlarmReporter(refused, sessions(), pause = {}).report(flight, "rang", 1L))
        assertEquals(1, refused.sent.size)
        val unpaired = FakeAlarmEvents(mutableListOf())
        assertFalse(AlarmReporter(unpaired, SessionManager(InMemoryTokenStore()), pause = {}).report(flight, "rang", 1L))
        assertEquals(0, unpaired.sent.size)
    }
}
