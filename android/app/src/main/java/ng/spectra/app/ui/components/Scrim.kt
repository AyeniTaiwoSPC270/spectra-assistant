package ng.spectra.app.ui.components

import androidx.compose.ui.graphics.Color

/** What dims the screen behind an overlay. Black in both themes: the ink colour is light in dark mode and would wash the screen out. */
val Scrim = Color.Black.copy(alpha = 0.5f)
