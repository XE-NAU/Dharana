package app.dharana.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DownloadsTest {
    @Test
    fun theNameComesFromTheHeader() {
        assertEquals("plan.xlsx", fileNameFrom("attachment; filename=\"plan.xlsx\""))
        assertEquals("plan.xlsx", fileNameFrom("attachment; filename=plan.xlsx"))
        assertEquals("my \"best\" plan.txt", fileNameFrom("attachment; filename=\"my \\\"best\\\" plan.txt\""))
        assertEquals("a;b.txt", fileNameFrom("inline; filename=\"a;b.txt\"; size=3"))
    }

    @Test
    fun aNameWithOtherLettersIsDecoded() {
        assertEquals("café plan.txt", fileNameFrom("attachment; filename*=utf-8''caf%C3%A9%20plan.txt"))
        assertEquals("a+b.txt", fileNameFrom("attachment; filename*=UTF-8''a+b.txt"))
        // Both forms together: the one with the star wins.
        assertEquals("naïve.pdf", fileNameFrom("attachment; filename=\"naive.pdf\"; filename*=UTF-8'en'na%C3%AFve.pdf"))
    }

    @Test
    fun aHeaderWithoutANameGivesNull() {
        assertNull(fileNameFrom(null))
        assertNull(fileNameFrom(""))
        assertNull(fileNameFrom("attachment"))
        assertNull(fileNameFrom("attachment; filename=\"\""))
        assertNull(fileNameFrom("attachment; filename*=utf-8''%E0%A4%A"))
    }

    @Test
    fun aNameIsMadeSafeToSave() {
        assertEquals("passwd", safeFileName("../../etc/passwd"))
        assertEquals("notes.txt", safeFileName("C:\\Users\\me\\notes.txt"))
        assertEquals("what now.txt", safeFileName("what? now*.txt"))
        assertEquals("file", safeFileName("  ..  "))
        assertEquals("file", safeFileName("\u0000\n"))
        val long = safeFileName("a".repeat(300) + ".xlsx")
        assertEquals(120, long.length)
        assertEquals("xlsx", long.substringAfterLast('.'))
    }
}
