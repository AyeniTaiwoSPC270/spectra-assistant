package ng.spectra.app.ui.home

import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.ChannelRowModel

sealed interface HomeUi {
    data object Loading : HomeUi

    data class Ready(
        val greeting: String,
        val spectra: CharState,
        val needsYou: Int,
        val running: Int,
        val done: Int,
        val channels: List<ChannelRowModel>,
        /** True when the last refresh failed and the numbers shown are from earlier. */
        val offline: Boolean,
    ) : HomeUi

    data class Unreachable(val message: String) : HomeUi
}
