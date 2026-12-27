package app.dharana.android

import java.net.URLDecoder

/**
 * The name a server gives a download in its Content-Disposition header, such as
 * `attachment; filename="plan.xlsx"` or `attachment; filename*=utf-8''caf%C3%A9.txt`.
 * Returns null when the header names no file.
 */
fun fileNameFrom(disposition: String?): String? {
    if (disposition.isNullOrBlank()) return null
    // The form with a star carries letters outside plain English, so it is the one to believe when both are there.
    val coded = Regex("filename\\*\\s*=\\s*([\\w!#$&+.^`|~-]*)'[^']*'([^;]+)", RegexOption.IGNORE_CASE).find(disposition)
    if (coded != null) {
        val charset = coded.groupValues[1].ifEmpty { "utf-8" }
        try {
            // URLDecoder also turns "+" into a space, which is not meant here.
            return URLDecoder.decode(coded.groupValues[2].trim().replace("+", "%2B"), charset).ifBlank { null }
        } catch (error: Exception) {
            return null
        }
    }
    val quoted = Regex("filename\\s*=\\s*\"((?:[^\"\\\\]|\\\\.)*)\"", RegexOption.IGNORE_CASE).find(disposition)
    if (quoted != null) return quoted.groupValues[1].replace(Regex("\\\\(.)"), "$1").ifBlank { null }
    val bare = Regex("filename\\s*=\\s*([^;\\s]+)", RegexOption.IGNORE_CASE).find(disposition)
    return bare?.groupValues?.get(1)
}

/**
 * A name that is safe to save a file under: no folders in it, no characters a phone refuses,
 * not too long. A name with nothing left in it becomes "file".
 */
fun safeFileName(name: String): String {
    val last = name.substringAfterLast('/').substringAfterLast('\\')
    val clean = last.filter { it >= ' ' && it !in "<>:\"|?*" }.trim().trim('.')
    if (clean.isEmpty()) return "file"
    if (clean.length <= 120) return clean
    // The ending says what kind of file it is, so it is kept when a long name is cut.
    val ending = clean.substringAfterLast('.', "").take(10)
    return if (ending.isEmpty()) clean.take(120) else clean.take(119 - ending.length) + "." + ending
}
