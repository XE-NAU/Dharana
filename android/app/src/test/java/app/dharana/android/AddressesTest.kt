package app.dharana.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AddressesTest {
    @Test
    fun onlyAnAddressOnAPrivateNetworkIsPrivate() {
        for (host in listOf("10.0.2.2", "192.168.18.225", "172.16.0.1", "172.31.255.254", "169.254.3.4", "127.0.0.1")) {
            assertTrue(host, isPrivateAddress(host))
        }
        val others = listOf(
            "172.32.0.1", "172.15.0.1", "8.8.8.8", "192.169.1.1", "10.0.0.256", "10.0.0", "localhost",
            "office-pc", "printer.local", "10.0.0.1.example.com", "::1", "",
        )
        for (host in others) assertFalse(host, isPrivateAddress(host))
        assertFalse(isPrivateAddress(null))
    }

    @Test
    fun plainHttpIsFetchedFromAPrivateAddressOnly() {
        assertTrue(mayFetch("http", "192.168.18.225"))
        assertTrue(mayFetch("HTTP", "10.0.2.2"))
        assertFalse(mayFetch("http", "example.com"))
        assertFalse(mayFetch("http", "8.8.8.8"))
        assertFalse(mayFetch("http", "192.168.1.1.evil.test"))
        assertTrue(mayFetch("https", "dharana-server-production.up.railway.app"))
        assertFalse(mayFetch("ftp", "192.168.1.1"))
        assertFalse(mayFetch(null, null))
    }

    @Test
    fun onlyTheAppsOwnAddressIsItsOwnPage() {
        assertTrue(isOwnPage("https://app.dharana.local/"))
        assertTrue(isOwnPage("https://APP.dharana.local/#/abc/def"))
        assertFalse(isOwnPage("http://app.dharana.local/"))
        assertFalse(isOwnPage("https://app.dharana.local:8443/"))
        assertFalse(isOwnPage("https://app.dharana.local.evil.test/"))
        assertFalse(isOwnPage("https://evil.test/?https://app.dharana.local/"))
        assertFalse(isOwnPage("mailto:someone@app.dharana.local"))
        assertFalse(isOwnPage("not an address"))
    }

    @Test
    fun aPathLeadsToAFileInsideTheAppOrToNothing() {
        assertEquals("static/index.html", assetFor("/"))
        assertEquals("static/js/main.js", assetFor("/static/js/main.js"))
        assertNull(assetFor("/static/../secret"))
        assertNull(assetFor("/static/js/"))
        assertNull(assetFor("/api/config"))
        assertEquals("text/javascript", contentTypeOf("static/js/main.js"))
        assertEquals("text/html", contentTypeOf("static/index.html"))
        assertEquals("application/octet-stream", contentTypeOf("static/unknown"))
    }
}
