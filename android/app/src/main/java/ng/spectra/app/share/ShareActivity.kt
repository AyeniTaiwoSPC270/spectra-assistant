package ng.spectra.app.share

import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.SpectraApp
import ng.spectra.app.ui.theme.SpectraTheme

/** The share target: "Share to Spectra" from any app lands here, over whatever the owner was doing. */
class ShareActivity : ComponentActivity() {
    private val graph get() = (application as SpectraApp).graph

    private val model: ShareViewModel by viewModels {
        viewModelFactory {
            initializer {
                ShareViewModel(graph.api, graph.api, graph.sessions, reader())
            }
        }
    }

    private fun reader() = FileReader { uri: Uri ->
        runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) model.load(ShareParser.parse(intent, contentResolver))
        setContent {
            SpectraTheme {
                val state by model.state.collectAsStateWithLifecycle()
                LaunchedEffect(state.sent) {
                    if (state.sent) {
                        Toast.makeText(this@ShareActivity, "Handed to Spectra", Toast.LENGTH_SHORT).show()
                        finish()
                    }
                }
                ShareSheet(state, model::choose, model::onNote, model::send, onCancel = { finish() })
            }
        }
    }
}
