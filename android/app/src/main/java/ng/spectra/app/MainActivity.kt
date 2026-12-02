package ng.spectra.app

import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import ng.spectra.app.ui.AppRoot
import ng.spectra.app.ui.theme.SpectraTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val graph = (application as SpectraApp).graph
        setContent {
            SpectraTheme(reduceMotion = animationsAreOff()) {
                AppRoot(graph.sessions, graph.pairFactory, graph.homeFactory, graph.newChannelFactory, graph::chatFactory)
            }
        }
    }

    /** The system "remove animations" setting. Every animation in the app follows it. */
    private fun animationsAreOff() =
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
}
