package ng.spectra.app.link

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import ng.spectra.app.SpectraApp
import ng.spectra.app.data.UnauthorizedException

/**
 * The connection that lets her message first while the app is closed. It shows an ongoing
 * notification saying so (a foreground service must; it is a trust feature, not something to hide),
 * keeps the live event stream open, catches up on anything missed while it was down, and gives
 * every event to whoever is listening (notices become notifications; the phone powers answer here).
 */
class LinkService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val graph = (application as SpectraApp).graph
        if (intent?.action == ACTION_STOP) {
            graph.link.apply(false)
            return START_NOT_STICKY
        }
        val stop = PendingIntent.getService(
            this,
            0,
            Intent(this, LinkService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = graph.notifier.listening(stop)
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(Notifier.LINK_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(Notifier.LINK_NOTIFICATION_ID, notification)
        }
        if (job?.isActive != true) job = scope.launch { listen() }
        return START_STICKY
    }

    private suspend fun listen() {
        val graph = (application as SpectraApp).graph
        var attempt = 0L
        while (scope.isActive) {
            val session = graph.sessions.session.value ?: break
            if (!graph.noticeProcessor.catchUp(session)) {
                graph.sessions.clear()
                break
            }
            graph.linkListeners.forEach { runCatching { it.onConnected(session) } }
            try {
                graph.api.events(session).collect { event ->
                    attempt = 0
                    graph.noticeProcessor.onEvent(event)
                    graph.linkListeners.forEach { runCatching { it.onEvent(session, event) } }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                graph.sessions.clear()
                break
            } catch (e: Exception) {
                // A dropped stream is normal on a phone; pause, then reconnect and catch up.
            }
            attempt += 1
            delay(minOf(5_000L * attempt, 60_000L))
        }
        stopSelf()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "ng.spectra.app.STOP_LINK"
    }
}

/** Something that wants to hear the live connection: the phone powers, the widget. Called off the main thread. */
interface LinkListener {
    suspend fun onConnected(session: ng.spectra.app.data.Session) {}
    suspend fun onEvent(session: ng.spectra.app.data.Session, event: ng.spectra.app.data.ServerEvent) {}
}
