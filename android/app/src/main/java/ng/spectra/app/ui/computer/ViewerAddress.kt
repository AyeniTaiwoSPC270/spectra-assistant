package ng.spectra.app.ui.computer

import ng.spectra.app.data.Address
import ng.spectra.app.data.ServerAddress
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Which address the in-app viewer may load. The same rule as the server address he pairs with (plain HTTP
 * only on his own network, otherwise HTTPS), and never the phone itself, because a loopback address
 * cannot be her screen. Anything else, such as a script or a file address, is never opened.
 */
object ViewerAddress {
    fun allowed(url: String): Boolean {
        if (!url.contains("://")) return false
        if (ServerAddress.parse(url) !is Address.Ok) return false
        val host = url.toHttpUrlOrNull()?.host ?: return false
        return host != "localhost" && !host.startsWith("127.") && host != "::1"
    }

    /** The host the viewer stays on; a page it opens may not take it anywhere else. */
    fun hostOf(url: String): String? = url.toHttpUrlOrNull()?.host
}
