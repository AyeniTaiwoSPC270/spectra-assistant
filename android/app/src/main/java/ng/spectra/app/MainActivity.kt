package ng.spectra.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import ng.spectra.app.ui.AppRoot
import ng.spectra.app.ui.LaunchRequest
import ng.spectra.app.ui.theme.SpectraTheme

class MainActivity : ComponentActivity() {
    private val graph get() = (application as SpectraApp).graph

    /** Where a notification, the widget or the tile wants the app to open; handed on once and cleared. */
    private var launch by mutableStateOf<LaunchRequest?>(null)

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        // Whatever he answered, the connection starts if it now may.
        graph.link.ensureRunning()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        launch = LaunchRequest.from(intent)
        setContent {
            SpectraTheme(reduceMotion = animationsAreOff()) {
                AppRoot(graph, launch, onLaunchHandled = { launch = null })
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        launch = LaunchRequest.from(intent)
    }

    override fun onStart() {
        super.onStart()
        askForNotificationsOnce()
        graph.link.ensureRunning()
    }

    /** Asked once, after pairing, because without it she cannot message him first. Refusing is fine; the Me screen shows the state. */
    private fun askForNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33) return
        if (graph.sessions.session.value == null || graph.prefs.askedForNotifications) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        graph.prefs.askedForNotifications = true
        askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    /** The system "remove animations" setting. Every animation in the app follows it. */
    private fun animationsAreOff() =
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
}
