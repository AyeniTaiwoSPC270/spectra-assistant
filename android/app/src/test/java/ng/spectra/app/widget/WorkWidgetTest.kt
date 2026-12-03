package ng.spectra.app.widget

import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.Context
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import ng.spectra.app.R
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.LaunchRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WorkWidgetTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    @Before
    fun forgetWhatWasHeard() {
        context.getSharedPreferences("spectra_widget", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun draw(model: WidgetModel): View = WorkWidgetUpdater.render(context, model).apply(context, FrameLayout(context))

    // ---- the line ----

    @Test
    fun theLineSaysWhatMattersMost() {
        assertEquals("Nothing needs you", WorkWidgetUpdater.model(0, 0).line)
        assertEquals("1 needs you", WorkWidgetUpdater.model(1, 0).line)
        assertEquals("2 need you", WorkWidgetUpdater.model(2, 1).line)
        assertEquals("what needs him beats what is running", "2 need you", WorkWidgetUpdater.model(2, 5).line)
        assertEquals("3 running", WorkWidgetUpdater.model(0, 3).line)
        assertEquals("1 running", WorkWidgetUpdater.model(0, 1).line)
    }

    // ---- the picture ----

    @Test
    fun theLineAndTheBadgeAreDrawnAndTheBadgeIsHiddenAtZero() {
        val quiet = draw(WorkWidgetUpdater.model(0, 0))
        assertEquals("Nothing needs you", quiet.findViewById<TextView>(R.id.widget_line).text.toString())
        assertEquals(View.GONE, quiet.findViewById<View>(R.id.widget_badge).visibility)

        val busy = draw(WorkWidgetUpdater.model(2, 1))
        assertEquals("2 need you", busy.findViewById<TextView>(R.id.widget_line).text.toString())
        assertEquals(View.VISIBLE, busy.findViewById<View>(R.id.widget_badge).visibility)
        assertEquals("2", busy.findViewById<TextView>(R.id.widget_badge).text.toString())
    }

    @Test
    fun theWholeWidgetOpensWorkAndTheAskButtonOpensTheChat() {
        val app = context as Application
        val view = draw(WorkWidgetUpdater.model(1, 0))

        view.findViewById<View>(R.id.widget_root).performClick()
        val work = shadowOf(app).nextStartedActivity
        assertEquals("work", work.getStringExtra(LaunchRequest.EXTRA_OPEN))

        view.findViewById<View>(R.id.widget_ask).performClick()
        val ask = shadowOf(app).nextStartedActivity
        assertEquals("ask", ask.getStringExtra(LaunchRequest.EXTRA_OPEN))
        assertEquals(LaunchRequest.Ask, LaunchRequest.from(ask))
    }

    @Test
    fun theAskButtonIsNamedForTalkBack() {
        val view = draw(WorkWidgetUpdater.model(0, 0))
        assertEquals("Ask Spectra", view.findViewById<View>(R.id.widget_ask).contentDescription.toString())
        assertTrue(view.findViewById<View>(R.id.widget_root).contentDescription.toString().startsWith("Spectra. Nothing needs you"))
    }

    // ---- staying honest when nothing has been heard ----

    @Test
    fun nothingHeardYetReadsAsStaleNotAsAllQuiet() {
        assertEquals("Tap to check on her", WorkWidgetUpdater.current(context, now = 1_000_000L).line)
    }

    @Test
    fun whatWasHeardIsShownUntilItIsThreeHoursOld() {
        val heard = 1_000_000_000L
        WorkWidgetUpdater.remember(context, WorkWidgetUpdater.model(2, 0), heard)
        assertEquals("2 need you", WorkWidgetUpdater.current(context, heard + WorkWidgetUpdater.STALE_MS).line)
        assertEquals("Tap to check on her", WorkWidgetUpdater.current(context, heard + WorkWidgetUpdater.STALE_MS + 1).line)
    }

    @Test
    fun onlyCountsAreEverStored() {
        WorkWidgetUpdater.push(context, WorkWidgetUpdater.model(2, 1), 5_000L)
        val stored = context.getSharedPreferences("spectra_widget", Context.MODE_PRIVATE).all
        assertEquals(setOf("needs", "running", "at"), stored.keys)
    }

    @Test
    fun pushingRedrawsAWidgetThatIsOnTheHomeScreen() {
        val manager = AppWidgetManager.getInstance(context)
        val id = shadowOf(manager).createWidget(WorkWidget::class.java, R.layout.widget_work)
        WorkWidgetUpdater.push(context, WorkWidgetUpdater.model(3, 0), 5_000L)
        val shown = shadowOf(manager).getViewFor(id)
        assertNotNull(shown)
        assertEquals("3 need you", shown.findViewById<TextView>(R.id.widget_line).text.toString())
    }

    @Test
    fun pushingWithNoWidgetOnTheHomeScreenIsHarmless() {
        WorkWidgetUpdater.push(context, WorkWidgetUpdater.model(1, 0), 5_000L)
        assertEquals("1 needs you", WorkWidgetUpdater.current(context, 5_001L).line)
    }

    @Test
    fun placingTheWidgetDrawsTheLastHeardOrTheStaleLine() {
        val manager = AppWidgetManager.getInstance(context)
        val id = shadowOf(manager).createWidget(WorkWidget::class.java, R.layout.widget_work)
        WorkWidget().onUpdate(context, manager, intArrayOf(id))
        assertEquals("Tap to check on her", shadowOf(manager).getViewFor(id).findViewById<TextView>(R.id.widget_line).text.toString())
    }

    // ---- feeding it from the live connection ----

    private fun home(needs: Int, running: Int) = ApiResult.Ok(HomeResponse(1, SpectraSummary("idle"), TodaySummary(needs, running, 0), emptyList()))

    private class Clock(var now: Long = 100_000L)

    @Test
    fun aRefreshReadsHomeOnceAndPushesTheTwoCounts() = runBlocking {
        val gateway = FakeGateway(homeScript = listOf(home(2, 1)))
        val pushed = mutableListOf<WidgetModel>()
        WidgetRefresher(gateway, { pushed += it }, { 100_000L }).refresh(session)
        assertEquals(listOf(WorkWidgetUpdater.model(2, 1)), pushed)
        assertEquals(1, gateway.homeCalls)
    }

    @Test
    fun refreshesAreAtMostOneEveryThirtySecondsUnlessForced() = runBlocking {
        val clock = Clock()
        val gateway = FakeGateway(homeScript = listOf(home(1, 0)))
        val refresher = WidgetRefresher(gateway, {}, { clock.now })
        refresher.refresh(session)
        clock.now += 29_000
        refresher.refresh(session)
        assertEquals("inside the gap nothing is read", 1, gateway.homeCalls)
        refresher.refresh(session, force = true)
        assertEquals("a reconnect is always read", 2, gateway.homeCalls)
        clock.now += 31_000
        refresher.refresh(session)
        assertEquals(3, gateway.homeCalls)
    }

    @Test
    fun aFailedReadPushesNothing() = runBlocking {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unreachable, "no signal")))
        val pushed = mutableListOf<WidgetModel>()
        WidgetRefresher(gateway, { pushed += it }, { 100_000L }).refresh(session)
        assertTrue(pushed.isEmpty())
    }

    @Test
    fun theListenerRefreshesOnConnectAndOnRunAndNoticeEventsOnly() = runBlocking {
        val clock = Clock()
        val gateway = FakeGateway(homeScript = listOf(home(1, 0)))
        val listener = WidgetLinkListener(WidgetRefresher(gateway, {}, { clock.now }))
        listener.onConnected(session)
        assertEquals(1, gateway.homeCalls)
        clock.now += 60_000
        listener.onEvent(session, ServerEvent("channel_message", "{}"))
        listener.onEvent(session, ServerEvent("heartbeat", "{}"))
        assertEquals("other events do not read Home", 1, gateway.homeCalls)
        listener.onEvent(session, ServerEvent("run", "{}"))
        assertEquals(2, gateway.homeCalls)
        clock.now += 60_000
        listener.onEvent(session, ServerEvent("notice", "{}"))
        assertEquals(3, gateway.homeCalls)
    }
}
