package app.dharana.android

import java.net.URI

/** The made-up address the app's own pages have. Nothing outside the phone answers at it: the app does. */
const val APP_HOST = "app.dharana.local"
const val HOME = "https://$APP_HOST/"

/**
 * True for an address on a home or office network, or this phone itself:
 * 10.x.x.x, 172.16 to 172.31, 192.168.x.x, 169.254.x.x and 127.x.x.x. A name is never one.
 */
fun isPrivateAddress(host: String?): Boolean {
    val parts = (host ?: "").split(".").map { it.toIntOrNull() }
    if (parts.size != 4 || parts.any { it == null || it !in 0..255 }) return false
    val (a, b) = parts.map { it!! }
    return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31) || (a == 169 && b == 254)
}

/**
 * What the page may fetch from outside the app: anything over https, and plain http only from
 * a private address, which is how a PC on the same Wi-Fi shares its spaces.
 */
fun mayFetch(scheme: String?, host: String?): Boolean {
    return when (scheme?.lowercase()) {
        "https" -> true
        "http" -> isPrivateAddress(host)
        else -> false
    }
}

/** True when an address is one of the app's own pages. */
fun isOwnPage(address: String): Boolean {
    val uri = try {
        URI(address.trim())
    } catch (error: Exception) {
        return false
    }
    val port = uri.port == -1 || uri.port == 443
    return uri.scheme.equals("https", ignoreCase = true) && uri.host.equals(APP_HOST, ignoreCase = true) && port
}

/**
 * The file inside the app that answers a path of the app's own address, or null when there is none.
 * "/" is the page itself, and everything else it loads lies under "/static/".
 */
fun assetFor(path: String?): String? {
    if (path == null || path == "/") return "static/index.html"
    if (!path.startsWith("/static/") || path.contains("..") || path.endsWith("/")) return null
    return path.removePrefix("/")
}

/** The kind of content a file is, by its ending, as a browser needs to be told. */
fun contentTypeOf(name: String): String {
    return when (name.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html"
        "css" -> "text/css"
        // A module is only run when it is said to be JavaScript.
        "js", "mjs" -> "text/javascript"
        "json" -> "application/json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "ico" -> "image/x-icon"
        else -> "application/octet-stream"
    }
}
