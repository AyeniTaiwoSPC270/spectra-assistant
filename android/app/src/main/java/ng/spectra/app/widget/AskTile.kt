package ng.spectra.app.widget

import android.app.PendingIntent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import ng.spectra.app.ui.LaunchRequest

/** "Ask Spectra" in the quick settings: one tap opens the app on the chat, ready to type or talk. */
class AskTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            label = "Ask Spectra"
            updateTile()
        }
    }

    override fun onClick() {
        val open = { openChat() }
        // On a locked phone the tile asks for the unlock first, so nothing opens over the lock screen.
        if (isLocked) unlockAndRun(open) else open()
    }

    private fun openChat() {
        val intent = LaunchRequest.intentFor(this, LaunchRequest.Ask)
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }
}
