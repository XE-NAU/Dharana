package app.dharana.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {
    @Test
    fun aNameWithoutHttpGetsHttps() {
        assertEquals(Checked("https://dharana.example.com"), checkAddress("  dharana.example.com "))
        assertEquals(Checked("https://dharana.example.com/team"), checkAddress("dharana.example.com/team"))
    }

    @Test
    fun aLocalAddressWithoutHttpGetsPlainHttp() {
        assertEquals(Checked("http://192.168.1.20:8765"), checkAddress("192.168.1.20:8765"))
        assertEquals(Checked("http://127.0.0.1:8851"), checkAddress("127.0.0.1:8851"))
        assertEquals(Checked("http://office-pc:8765"), checkAddress("office-pc:8765"))
    }

    @Test
    fun plainHttpIsRefusedOutsideTheLocalNetwork() {
        assertEquals(Problem.NEEDS_HTTPS, checkAddress("http://dharana.example.com").problem)
        assertEquals(Problem.NEEDS_HTTPS, checkAddress("http://8.8.8.8:8765").problem)
        assertEquals(Problem.NEEDS_HTTPS, checkAddress("http://172.32.0.1").problem)
        assertEquals(Problem.NEEDS_HTTPS, checkAddress("http://[2001:db8::1]:8765").problem)
        assertEquals(Checked("http://172.16.4.2"), checkAddress("http://172.16.4.2"))
        assertEquals(Checked("https://8.8.8.8"), checkAddress("https://8.8.8.8"))
    }

    @Test
    fun whatIsNotAnAddressIsRefused() {
        assertEquals(Problem.EMPTY, checkAddress("   ").problem)
        assertEquals(Problem.NOT_AN_ADDRESS, checkAddress("ftp://files.example.com").problem)
        assertEquals(Problem.NOT_AN_ADDRESS, checkAddress("my server").problem)
        assertEquals(Problem.NOT_AN_ADDRESS, checkAddress("https://").problem)
    }

    @Test
    fun aNameThatOnlyLooksLocalIsNotLocal() {
        assertFalse(isLocal("192.168.1.20.example.com"))
        assertFalse(isLocal("localhost.example.com"))
        assertFalse(isLocal("10.0.0.256"))
        assertTrue(isLocal("printer.local"))
    }

    @Test
    fun sameServerComparesSchemeNameAndPort() {
        val server = "https://dharana.example.com"
        assertTrue(sameServer(server, "https://DHARANA.example.com:443/static/style.css"))
        assertTrue(sameServer(server, "https://dharana.example.com/#/abc"))
        assertFalse(sameServer(server, "http://dharana.example.com/"))
        assertFalse(sameServer(server, "https://dharana.example.com:8443/"))
        assertFalse(sameServer(server, "https://dharana.example.com.evil.test/"))
        assertFalse(sameServer(server, "https://evil.test/?https://dharana.example.com"))
        assertFalse(sameServer(server, "mailto:someone@dharana.example.com"))
        assertFalse(sameServer("about:blank", "about:blank"))
    }
}
