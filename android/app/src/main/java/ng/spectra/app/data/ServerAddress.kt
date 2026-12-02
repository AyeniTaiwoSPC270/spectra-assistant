package ng.spectra.app.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

sealed interface Address {
    data class Ok(val baseUrl: String) : Address
    data class Rejected(val reason: String) : Address
}

/**
 * The server address the owner types. Plain HTTP is allowed only on his own network
 * (private ranges, Tailscale's 100.64.0.0/10 and .ts.net names), where the traffic is
 * already encrypted by the network; anywhere else it must be HTTPS.
 */
object ServerAddress {
    fun parse(input: String): Address {
        val text = input.trim()
        if (text.isEmpty()) return Address.Rejected("Type the address of your Spectra server.")
        if (text.any { it.isWhitespace() }) return Address.Rejected("That does not look like an address.")

        val hasScheme = text.contains("://")
        val scheme = if (hasScheme) text.substringBefore("://").lowercase() else null
        if (scheme != null && scheme != "http" && scheme != "https") return Address.Rejected("Use an address that starts with http:// or https://.")

        val probe = (if (hasScheme) text else "http://$text").toHttpUrlOrNull()
            ?: return Address.Rejected("That does not look like an address.")
        if (probe.username.isNotEmpty() || probe.password.isNotEmpty()) {
            return Address.Rejected("Leave the user name and password out of the address.")
        }

        val own = isOwnNetwork(probe.host)
        val chosen = scheme ?: if (own) "http" else "https"
        if (chosen == "http" && !own) return Address.Rejected("Outside your own network the address must start with https://.")

        val url = probe.newBuilder().scheme(chosen).build()
        val host = if (url.host.contains(':')) "[${url.host}]" else url.host
        val port = if (url.port == HttpUrl.defaultPort(url.scheme)) "" else ":${url.port}"
        return Address.Ok("${url.scheme}://$host$port")
    }

    internal fun isOwnNetwork(host: String): Boolean {
        val h = host.lowercase()
        if (h == "localhost" || h.endsWith(".local") || h.endsWith(".ts.net")) return true
        val parts = h.split(".").map { it.toIntOrNull() ?: return false }
        if (parts.size != 4 || parts.any { it !in 0..255 }) return false
        val (a, b) = parts
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31) || (a == 100 && b in 64..127)
    }
}
