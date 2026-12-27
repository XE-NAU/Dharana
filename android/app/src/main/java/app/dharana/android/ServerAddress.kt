package app.dharana.android

import java.net.URI

/** What can be wrong with an address the user typed. */
enum class Problem { EMPTY, NOT_AN_ADDRESS, NEEDS_HTTPS }

/** The answer of [checkAddress]: either a full address to open, or what is wrong. */
data class Checked(val address: String = "", val problem: Problem? = null)

/**
 * Turns what the user typed into a full address.
 * "dharana.example.com" becomes "https://dharana.example.com", and "192.168.1.20:8765" becomes
 * "http://192.168.1.20:8765". Plain http is only accepted for a computer on the user's own network.
 */
fun checkAddress(typed: String): Checked {
    val text = typed.trim()
    if (text.isEmpty()) return Checked(problem = Problem.EMPTY)
    // Without "http://" or "https://" in front, choose by where the address points.
    val full = when {
        text.contains("://") -> text
        isLocal(hostOf("http://$text")) -> "http://$text"
        else -> "https://$text"
    }
    val scheme = full.substringBefore("://").lowercase()
    val host = hostOf(full)
    if (host.isEmpty() || scheme !in listOf("http", "https")) return Checked(problem = Problem.NOT_AN_ADDRESS)
    if (scheme == "http" && !isLocal(host)) return Checked(problem = Problem.NEEDS_HTTPS)
    return Checked(address = full)
}

/** True when both addresses are on the same server: same http or https, same name, same port. */
fun sameServer(first: String, second: String): Boolean {
    return hostOf(first).isNotEmpty() && originOf(first) == originOf(second)
}

/** True for this phone itself and for addresses that only exist on a home or office network. */
fun isLocal(host: String): Boolean {
    val name = host.lowercase()
    // An address written with colons (IPv6) is not recognised as local, so it needs https.
    if (name.contains(":")) return false
    if (name == "localhost" || name.endsWith(".local")) return true
    val parts = name.split(".").map { it.toIntOrNull() }
    // A name with no dot in it, such as "office-pc", can only be found on the local network.
    if (parts.size == 1) return name.isNotEmpty() && parts[0] == null
    if (parts.size != 4 || parts.any { it == null || it !in 0..255 }) return false
    val (a, b) = parts.map { it!! }
    return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31) || (a == 169 && b == 254)
}

private fun parse(address: String): URI? {
    return try {
        URI(address.trim())
    } catch (error: Exception) {
        null
    }
}

private fun hostOf(address: String): String = parse(address)?.host ?: ""

private fun originOf(address: String): String {
    val uri = parse(address) ?: return ""
    val scheme = (uri.scheme ?: "").lowercase()
    val port = if (uri.port != -1) uri.port else if (scheme == "https") 443 else 80
    return "$scheme://${(uri.host ?: "").lowercase()}:$port"
}
