package ng.spectra.app.ui

import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LaunchRequestTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun everyRequestSurvivesTheRoundTripThroughAnIntent() {
        for (request in listOf(LaunchRequest.Work, LaunchRequest.Run(42), LaunchRequest.Ask)) {
            assertEquals(request, LaunchRequest.from(LaunchRequest.intentFor(context, request)))
        }
    }

    @Test
    fun anOrdinaryLaunchIsNotARequest() {
        assertNull(LaunchRequest.from(null))
        assertNull(LaunchRequest.from(Intent(Intent.ACTION_MAIN)))
        assertNull(LaunchRequest.from(Intent().putExtra("open", "something else")))
    }

    @Test
    fun aRunRequestWithoutAUsableIdFallsBackToTheEverythingScreen() {
        assertEquals(LaunchRequest.Work, LaunchRequest.from(Intent().putExtra("open", "run")))
        assertEquals(LaunchRequest.Work, LaunchRequest.from(Intent().putExtra("open", "run").putExtra("runId", 0L)))
    }

    @Test
    fun theIntentIsSingleTopSoAnOpenAppReceivesItAsANewIntent() {
        val flags = LaunchRequest.intentFor(context, LaunchRequest.Work).flags
        assertTrue((flags and Intent.FLAG_ACTIVITY_SINGLE_TOP) != 0)
        assertTrue((flags and Intent.FLAG_ACTIVITY_CLEAR_TOP) != 0)
        assertTrue((flags and Intent.FLAG_ACTIVITY_NEW_TASK) != 0)
    }
}
