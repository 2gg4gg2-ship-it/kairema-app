package com.kairema.app.attach

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import java.io.File
import java.nio.file.Files

class ZipTextTest {
    private fun zip(vararg entries: Pair<String, ByteArray>): ByteArray {
        val bos = ByteArrayOutputStream()
        ZipOutputStream(bos).use { z ->
            for ((name, data) in entries) {
                z.putNextEntry(ZipEntry(name))
                z.write(data)
                z.closeEntry()
            }
        }
        return bos.toByteArray()
    }

    @Test fun textFilesAreIncluded() {
        val t = ZipText.toText("proj.zip", zip("src/Main.kt" to "fun main() = println(\"привет\")".toByteArray()))
        assertTrue(t.startsWith("АРХИВ «proj.zip»"))
        assertTrue(t.contains("- src/Main.kt"))
        assertTrue(t.contains("===== src/Main.kt ====="))
        assertTrue(t.contains("println(\"привет\")"))
        assertTrue(t.contains("текстовых передано: 1"))
    }

    @Test fun binaryAndServiceFilesAreSkipped() {
        val bin = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0, 1, 2)
        val t = ZipText.toText(
            "a.zip",
            zip(
                "logo.png" to bin,
                "node_modules/x/index.js" to "x".toByteArray(),
                ".git/HEAD" to "ref".toByteArray(),
                "README.md" to "hello".toByteArray()
            )
        )
        assertTrue(t.contains("- README.md"))
        assertTrue(t.contains("logo.png (не текст, пропущен)"))
        assertFalse(t.contains("node_modules"))
        assertFalse(t.contains(".git/HEAD"))
        assertTrue(t.contains("Файлов в архиве: 2, текстовых передано: 1, пропущено: 1"))
    }

    @Test fun invalidUtf8IsNotText() {
        val t = ZipText.toText("b.zip", zip("data.txt" to byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x41)))
        assertTrue(t.contains("data.txt (не текст, пропущен)"))
        assertTrue(t.contains("текстовых передано: 0"))
    }

    @Test fun notAZipGivesClearMessage() {
        val t = ZipText.toText("c.zip", "это не архив".toByteArray())
        assertTrue(t.startsWith("Архив «c.zip» не удалось прочитать"))
    }

    @Test fun limitIsFourHundredKilobytesPerFile() {
        val ok = ByteArray(400 * 1024) { 0x61 }
        val tooBig = ByteArray(400 * 1024 + 1) { 0x61 }
        val t = ZipText.toText("d.zip", zip("ok.txt" to ok, "big.txt" to tooBig))
        assertTrue(t.contains("- ok.txt (400 КБ)"))
        assertTrue(t.contains("- big.txt (больше 400 КБ, пропущен)"))
        assertTrue(t.contains("текстовых передано: 1, пропущено: 1"))
    }

    @Test fun limitsAreParameters() {
        val t = ZipText.toText(
            "e.zip",
            zip("a.txt" to "aaa".toByteArray(), "b.txt" to "bbb".toByteArray(), "c.txt" to "ccc".toByteArray()),
            lim = ZipLimits(maxEntries = 2)
        )
        assertTrue(t.contains("текстовых передано: 2"))
        assertTrue(t.contains("Архив большой: часть файлов не передана."))
        assertFalse(t.contains("c.txt"))
    }

    @Test fun listShowsSizes() {
        val t = ZipText.toText("f.zip", zip("notes.md" to "x".repeat(2048).toByteArray()))
        assertTrue(t.contains("- notes.md (2 КБ)"))
    }

    @Test fun folderNameIsSafe() {
        assertEquals("my project", ZipText.folderName("my project.zip"))
        assertEquals("проект 1_", ZipText.folderName("проект 1!.zip"))
        assertEquals("archive", ZipText.folderName(".zip"))
    }

    @Test fun unpackWritesFilesAndRejectsEscapes() {
        val dir = Files.createTempDirectory("ziptest").toFile()
        val n = ZipText.unpack(
            zip(
                "src/Main.kt" to "ok".toByteArray(),
                "../evil.txt" to "bad".toByteArray(),
                "/abs.txt" to "bad".toByteArray(),
                "README.md" to "hi".toByteArray(),
                "node_modules/x.js" to "x".toByteArray()
            ),
            File(dir, "proj")
        )
        assertEquals(3, n)
        assertTrue(File(dir, "proj/src/Main.kt").isFile)
        assertTrue(File(dir, "proj/README.md").isFile)
        assertFalse(File(dir, "proj/node_modules/x.js").exists())
        assertFalse(File(dir, "evil.txt").exists())
        assertFalse(File(dir, "abs.txt").exists())
    }

    @Test fun unpackSkipsFileOverLimit() {
        val dir = Files.createTempDirectory("ziptest2").toFile()
        val n = ZipText.unpack(
            zip("a.bin" to ByteArray(2000) { 1 }, "b.txt" to "ok".toByteArray()),
            File(dir, "p"),
            ZipLimits(maxUnpackFileBytes = 1000)
        )
        assertEquals(1, n)
        assertFalse(File(dir, "p/a.bin").exists())
        assertTrue(File(dir, "p/b.txt").isFile)
    }

    @Test fun headerShowsAgentFolder() {
        val t = ZipText.toText("w.zip", zip("a.txt" to "hi".toByteArray()), folder = "kairema-work/w")
        assertTrue(t.contains("ПАПКА АГЕНТА: «kairema-work/w»"))
        assertTrue(t.contains("read_file"))
    }

    @Test fun listingWithoutContentKeepsNamesOnly() {
        val t = ZipText.toText("p.zip", zip("src/Main.kt" to "SECRET_TEXT_123".toByteArray()), "kairema-work/p", withContent = false)
        assertTrue(t.contains("- src/Main.kt"))
        assertTrue(t.contains("ПАПКА АГЕНТА: «kairema-work/p»"))
        assertFalse(t.contains("SECRET_TEXT_123"))
        assertFalse(t.contains("СОДЕРЖИМОЕ"))
    }
    @Test fun unpackFileCountsSkippedServiceFolders() {
        val dir = Files.createTempDirectory("ziptest3").toFile()
        val zf = File(dir, "p.zip")
        zf.writeBytes(
            zip(
                "src/A.kt" to "a".toByteArray(),
                "node_modules/x/i.js" to "x".toByteArray(),
                "node_modules/y/j.js" to "y".toByteArray(),
                ".git/HEAD" to "ref".toByteArray()
            )
        )
        val r = ZipText.unpackFile(zf, File(dir, "out"))
        assertEquals(1, r.files)
        assertEquals(mapOf("node_modules" to 2, ".git" to 1), r.skipped)
        assertFalse(r.stopped)
        assertTrue(File(dir, "out/src/A.kt").isFile)
        assertFalse(File(dir, "out/node_modules").exists())
    }

    @Test fun workspaceTextShowsStructureButNoFileContent() {
        val dir = Files.createTempDirectory("ziptest4").toFile()
        val zf = File(dir, "q.zip")
        zf.writeBytes(zip("src/Main.kt" to "SECRET_CODE_42".toByteArray(), "README.md" to "hi".toByteArray()))
        val folder = File(dir, "out")
        val r = ZipText.unpackFile(zf, folder)
        val t = ZipText.workspaceText("q.zip", "kairema-work/q", folder, r)
        assertTrue(t.contains("ПАПКА АГЕНТА: «kairema-work/q»"))
        assertTrue(t.contains("Файлов: 2"))
        assertTrue(t.contains("src/ (1 файлов)"))
        assertTrue(t.contains("Main.kt"))
        assertFalse(t.contains("SECRET_CODE_42"))
    }

    /** Архив на диске: распаковка из файла, как в приложении. */
    private fun zipFileOf(dir: File, vararg entries: Pair<String, ByteArray>): File {
        val f = File(dir, "in.zip")
        f.writeBytes(zip(*entries))
        return f
    }

    /** Все файлы под корнем, пути относительно корня с «/». */
    private fun filesUnder(root: File): Set<String> =
        root.walkTopDown().filter { it.isFile }.map { it.relativeTo(root).path.replace('\\', '/') }.toSet()

    /** Zip-slip: записи с «..», с обходом через середину пути, с обратным слэшем и с буквой диска не выходят из папки. */
    @Test fun zipSlipEntriesNeverLeaveTheFolder() {
        val base = Files.createTempDirectory("zipslip").toFile()
        val archive = zipFileOf(
            base,
            "../evil1.txt" to "x".toByteArray(),
            "a/../../evil2.txt" to "x".toByteArray(),
            "a/../../../evil3.txt" to "x".toByteArray(),
            "..\\evil4.txt" to "x".toByteArray(),
            "C:/win5.txt" to "x".toByteArray(),
            "/abs6.txt" to "x".toByteArray(),
            "ok/x.txt" to "fine".toByteArray()
        )
        val dest = File(base, "proj")
        val r = ZipText.unpackFile(archive, dest)
        // «/abs6.txt» становится «abs6.txt» внутри папки проекта: это безопасно, а не выход наружу
        assertEquals(2, r.files)
        assertEquals(setOf("abs6.txt", "ok/x.txt"), filesUnder(dest))
        assertEquals(setOf("in.zip", "proj/abs6.txt", "proj/ok/x.txt"), filesUnder(base))
        assertFalse(File(base, "evil1.txt").exists())
        assertFalse(File(base, "evil2.txt").exists())
        assertFalse(File(base, "evil3.txt").exists())
        assertFalse(File(base, "evil4.txt").exists())
    }

    /** Общий объём распаковки: файлы не превышают лимит, после исчерпания объёма распаковка останавливается. */
    @Test fun unpackStopsWhenTotalBytesLimitIsReached() {
        val base = Files.createTempDirectory("ziplimit").toFile()
        val archive = zipFileOf(
            base,
            "a.bin" to ByteArray(40_000) { 1 },
            "b.bin" to ByteArray(40_000) { 2 },
            "c.txt" to "later".toByteArray()
        )
        val dest = File(base, "p")
        val r = ZipText.unpackFile(archive, dest, ZipLimits(maxUnpackBytes = 80_000, maxUnpackFileBytes = 1_000_000))
        assertEquals(2, r.files)
        assertEquals(80_000L, r.bytes)
        assertTrue(r.stopped)
        assertEquals(setOf("a.bin", "b.bin"), filesUnder(dest))
        assertEquals(80_000L, dest.walkTopDown().filter { it.isFile }.sumOf { it.length() })
    }

    /** Файл больше оставшегося объёма пропускается целиком: общий лимит не превышается даже на одном байте. */
    @Test fun fileLargerThanRemainingRoomIsDropped() {
        val base = Files.createTempDirectory("ziproom").toFile()
        val archive = zipFileOf(
            base,
            "a.bin" to ByteArray(40_000) { 1 },
            "b.bin" to ByteArray(50_000) { 2 }
        )
        val dest = File(base, "p")
        val r = ZipText.unpackFile(archive, dest, ZipLimits(maxUnpackBytes = 80_000, maxUnpackFileBytes = 1_000_000))
        assertEquals(1, r.files)
        assertEquals(1, r.tooBig)
        assertFalse(r.stopped)
        assertEquals(setOf("a.bin"), filesUnder(dest))
        assertTrue(dest.walkTopDown().filter { it.isFile }.sumOf { it.length() } <= 80_000L)
    }

    /** Лимит числа записей: лишние записи не распаковываются, распаковка помечена как остановленная. */
    @Test fun unpackStopsAtEntryLimit() {
        val base = Files.createTempDirectory("zipentries").toFile()
        val archive = zipFileOf(
            base,
            "1.txt" to "a".toByteArray(),
            "2.txt" to "b".toByteArray(),
            "3.txt" to "c".toByteArray()
        )
        val dest = File(base, "p")
        val r = ZipText.unpackFile(archive, dest, ZipLimits(maxUnpackEntries = 2))
        assertEquals(2, r.files)
        assertTrue(r.stopped)
        assertFalse(File(dest, "3.txt").exists())
    }
}
