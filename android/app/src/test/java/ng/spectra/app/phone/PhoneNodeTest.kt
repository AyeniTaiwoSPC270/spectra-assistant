package ng.spectra.app.phone

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.InMemoryPreferences
import ng.spectra.app.data.PhoneGateway
import ng.spectra.app.data.PhoneRequestDto
import ng.spectra.app.data.Power
import ng.spectra.app.data.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PhoneNodeTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private class FakePhone(var pending: List<PhoneRequestDto> = emptyList(), var answerResult: ApiResult<Unit> = ApiResult.Ok(Unit)) : PhoneGateway {
        val answers = mutableListOf<Triple<Long, Boolean, JsonElement?>>()

        override suspend fun phoneRequests(session: Session): ApiResult<List<PhoneRequestDto>> = ApiResult.Ok(pending)

        override suspend fun answerPhone(session: Session, id: Long, answered: Boolean, result: JsonElement?): ApiResult<Unit> {
            answers += Triple(id, answered, result)
            return answerResult
        }
    }

    private class Allow(var granted: Set<Power> = Power.entries.toSet()) : Permissions {
        override fun has(power: Power) = power in granted
    }

    private val reply = buildJsonObject { put("opened", true) }
    private fun request(id: Long, capability: String) = PhoneRequestDto(id, capability, JsonObject(emptyMap()))

    private class Rig(val phone: FakePhone, val prefs: InMemoryPreferences, val permissions: Allow, val log: PhoneActivityLog, val node: PhoneNode)

    private fun rig(handlers: Map<Power, PhoneHandler>, on: Set<Power> = Power.entries.toSet(), granted: Set<Power> = Power.entries.toSet(), timeoutMs: Long = 8_000): Rig {
        val phone = FakePhone()
        val prefs = InMemoryPreferences().also { p -> on.forEach { p.setPower(it, true) } }
        val permissions = Allow(granted)
        val log = PhoneActivityLog(null, { 1_000L })
        return Rig(phone, prefs, permissions, log, PhoneNode(phone, PowerGate(prefs, permissions), handlers, log, timeoutMs))
    }

    @Test
    fun aPowerThatIsOnAndPermittedAnswersWithTheHandlersResult() = runBlocking {
        val rig = rig(mapOf(Power.Alarms to PhoneHandler { reply }))
        rig.node.onRequest(session, request(1, "alarm"))
        assertEquals(listOf(Triple(1L, true, reply as JsonElement?)), rig.phone.answers)
        assertEquals(listOf(Power.Alarms to "answered"), rig.log.entries().map { it.power to it.outcome })
    }

    @Test
    fun aPowerThatIsSwitchedOffIsRefusedAndTheHandlerNeverRuns() = runBlocking {
        var ran = false
        val rig = rig(mapOf(Power.Calendar to PhoneHandler { ran = true; reply }), on = emptySet())
        rig.node.onRequest(session, request(2, "calendar"))
        assertFalse(ran)
        assertEquals(listOf(Triple(2L, false, null as JsonElement?)), rig.phone.answers)
        assertEquals("denied", rig.log.entries().single().outcome)
    }

    @Test
    fun aPowerOnWithoutItsAndroidPermissionIsRefusedToo() = runBlocking {
        var ran = false
        val rig = rig(mapOf(Power.Contacts to PhoneHandler { ran = true; reply }), granted = emptySet())
        rig.node.onRequest(session, request(3, "contacts"))
        assertFalse(ran)
        assertFalse(rig.phone.answers.single().second)
    }

    @Test
    fun aPermissionWithdrawnMidwayIsADenialNotACrash() = runBlocking {
        val rig = rig(mapOf(Power.Calendar to PhoneHandler { throw SecurityException("revoked") }))
        rig.node.onRequest(session, request(4, "calendar"))
        assertFalse(rig.phone.answers.single().second)
        assertEquals("denied", rig.log.entries().single().outcome)
    }

    @Test
    fun anyOtherFailureOrATimeoutIsDeniedWithNoDetailAndLoggedAsFailed() = runBlocking {
        val rig = rig(
            mapOf(
                Power.Calendar to PhoneHandler { error("something with a secret path inside") },
                Power.Contacts to PhoneHandler { delay(10_000); reply },
            ),
            timeoutMs = 50,
        )
        rig.node.onRequest(session, request(5, "calendar"))
        rig.node.onRequest(session, request(6, "contacts"))
        assertEquals(listOf(false, false), rig.phone.answers.map { it.second })
        assertTrue(rig.phone.answers.all { it.third == null })
        assertEquals(listOf("failed", "failed"), rig.log.entries().map { it.outcome })
    }

    @Test
    fun anUnknownCapabilityIsDeniedWithoutALogEntry() = runBlocking {
        val rig = rig(mapOf(Power.Alarms to PhoneHandler { reply }))
        rig.node.onRequest(session, request(7, "camera"))
        assertEquals(listOf(Triple(7L, false, null as JsonElement?)), rig.phone.answers)
        assertTrue(rig.log.entries().isEmpty())
    }

    @Test
    fun theSameRequestHeardTwiceIsAnsweredOnce() = runBlocking {
        val rig = rig(mapOf(Power.Alarms to PhoneHandler { reply }))
        rig.node.onRequest(session, request(8, "alarm"))
        rig.node.onRequest(session, request(8, "alarm"))
        assertEquals(1, rig.phone.answers.size)
    }

    @Test
    fun catchingUpAnswersWhateverIsStillWaiting() = runBlocking {
        val rig = rig(mapOf(Power.Alarms to PhoneHandler { reply }))
        rig.phone.pending = listOf(request(9, "alarm"), request(10, "alarm"))
        rig.node.catchUp(session)
        assertEquals(listOf(9L, 10L), rig.phone.answers.map { it.first })
    }

    @Test
    fun aRequestTheServerAlreadyClosedIsIgnoredQuietly() = runBlocking {
        val rig = rig(mapOf(Power.Alarms to PhoneHandler { reply }))
        rig.phone.answerResult = ApiResult.Failed(FailureKind.Rejected, "That request is closed.", "ALREADY_CLOSED")
        rig.node.onRequest(session, request(11, "alarm"))
        assertEquals(1, rig.phone.answers.size)
    }

    @Test
    fun theLogKeepsTheLastFiftyNewestFirstAndSurvivesANewInstance() {
        val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("log-test", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        var clock = 0L
        val log = PhoneActivityLog(prefs, { clock += 1; clock })
        repeat(60) { log.record(if (it % 2 == 0) Power.Calendar else Power.Contacts, "answered") }
        val entries = PhoneActivityLog(prefs).entries()
        assertEquals(50, entries.size)
        assertEquals(60L, entries.first().ts)
        assertEquals(11L, entries.last().ts)
        log.clear()
        assertTrue(PhoneActivityLog(prefs).entries().isEmpty())
        assertNull(prefs.getString("phone_activity", null))
    }

    @Test
    fun theGateNamesWhatIsMissing() {
        val prefs = InMemoryPreferences()
        val permissions = Allow(setOf(Power.Alarms))
        val gate = PowerGate(prefs, permissions)
        assertEquals(Gate.Blocked("switched off"), gate.check(Power.Calendar))
        prefs.setPower(Power.Calendar, true)
        assertEquals(Gate.Blocked("needs Calendar permission"), gate.check(Power.Calendar))
        prefs.setPower(Power.Alarms, true)
        assertEquals(Gate.Allowed, gate.check(Power.Alarms))
    }
}
