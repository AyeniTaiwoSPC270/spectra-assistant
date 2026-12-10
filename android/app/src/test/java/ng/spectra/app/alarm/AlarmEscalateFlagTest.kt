package ng.spectra.app.alarm

import android.app.AlarmManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import ng.spectra.app.phone.NativeAlarmHandler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlarmEscalateFlagTest {
    private fun handler(store: AlarmStore): NativeAlarmHandler {
        val context = ApplicationProvider.getApplicationContext<Context>()
        shadowOf(context.getSystemService(AlarmManager::class.java)).let { }
        return NativeAlarmHandler(store, AlarmScheduler(context), nextId = { 77L })
    }

    private fun args(vararg pairs: Pair<String, Any>) = JsonObject(
        pairs.associate { (key, value) ->
            key to when (value) {
                is Boolean -> JsonPrimitive(value)
                is Number -> JsonPrimitive(value)
                else -> JsonPrimitive(value.toString())
            }
        },
    )

    @Test
    fun anAlarmAskedToWakeHimIsStoredAsOneThatEscalates() = runBlocking {
        val store = MemoryAlarmStore()
        handler(store).handle(args("time" to "04:45", "label" to "Flight", "escalate" to true))
        assertTrue(store.get(77)!!.escalate)
    }

    @Test
    fun anOrdinaryAlarmDoesNotEscalate() = runBlocking {
        val store = MemoryAlarmStore()
        handler(store).handle(args("time" to "07:00"))
        assertFalse(store.get(77)!!.escalate)
        assertEquals("07:00", store.get(77)!!.time)
    }
}
