package ng.spectra.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {
    private fun ok(input: String) = (ServerAddress.parse(input) as Address.Ok).baseUrl
    private fun rejected(input: String) = (ServerAddress.parse(input) as Address.Rejected).reason

    @Test
    fun aTailnetAddressWithoutASchemeUsesPlainHttp() {
        assertEquals("http://100.98.84.88", ok("100.98.84.88"))
        assertEquals("http://100.98.84.88", ok("  100.98.84.88  "))
    }

    @Test
    fun portsAreKeptAndTrailingPathsDropped() {
        assertEquals("http://100.98.84.88:3000", ok("http://100.98.84.88:3000/"))
        assertEquals("http://100.98.84.88", ok("http://100.98.84.88/some/path?x=1"))
    }

    @Test
    fun tailscaleAndLocalNamesCountAsYourOwnNetwork() {
        assertEquals("http://spectra.tail1234.ts.net", ok("spectra.tail1234.ts.net"))
        assertEquals("http://spectra.local", ok("spectra.local"))
        assertEquals("http://localhost:3000", ok("localhost:3000"))
    }

    @Test
    fun everyPrivateRangeIsOwnNetwork() {
        for (host in listOf("10.1.2.3", "192.168.1.20", "172.16.0.5", "172.31.255.1", "100.64.0.1", "100.127.255.254", "127.0.0.1")) {
            assertTrue("$host should be plain http", ok(host).startsWith("http://"))
        }
    }

    @Test
    fun addressesJustOutsideThoseRangesAreNotOwnNetwork() {
        for (host in listOf("172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "8.8.8.8")) {
            assertEquals("https://$host", ok(host))
            assertTrue("http://$host should be refused", ServerAddress.parse("http://$host") is Address.Rejected)
        }
    }

    @Test
    fun httpsIsAcceptedAnywhere() {
        assertEquals("https://spectra.example.com", ok("https://spectra.example.com/"))
        assertEquals("https://spectra.example.com", ok("spectra.example.com"))
    }

    @Test
    fun plainHttpOutsideYourNetworkIsRefusedWithAReason() {
        assertTrue(rejected("http://example.com").contains("https://"))
    }

    @Test
    fun otherSchemesAreRefused() {
        assertTrue(ServerAddress.parse("ftp://100.98.84.88") is Address.Rejected)
        assertTrue(ServerAddress.parse("ws://100.98.84.88") is Address.Rejected)
    }

    @Test
    fun aNameAndPasswordInTheAddressAreRefused() {
        assertTrue(ServerAddress.parse("http://owner:secret@100.98.84.88") is Address.Rejected)
    }

    @Test
    fun emptyAndNonsenseAreRefused() {
        for (input in listOf("", "   ", "not an address", "http://", "://100.98.84.88")) {
            assertTrue("'$input' should be refused", ServerAddress.parse(input) is Address.Rejected)
        }
    }

    @Test
    fun upperCaseIsNormalised() {
        assertEquals("http://100.98.84.88", ok("HTTP://100.98.84.88"))
        assertEquals("http://spectra.local", ok("SPECTRA.LOCAL"))
    }
}
