package com.kairema.app.attach

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.util.zip.ZipInputStream

/**
 * Лимиты чтения архива. Все числа живут здесь: меняются в одном месте, тесты берут их же.
 * maxEntries: сколько файлов максимум смотрим; maxFileBytes: максимум одного файла (несжатого);
 * maxTotalBytes: максимум всего несжатого текста из архива (защита от «зип-бомб»); maxTextChars: длина итогового документа.
 */
data class ZipLimits(
    val maxEntries: Int = 400,
    val maxFileBytes: Int = 400 * 1024,
    val maxTotalBytes: Long = 8L * 1024 * 1024,
    val maxTextChars: Int = 1_500_000,
    /** Размер самого архива, который принимаем (как в песочнице Claude). */
    val maxZipBytes: Long = 30L * 1024 * 1024,
    /** Распаковка в папку агента: файлов и общий объём. */
    val maxUnpackEntries: Int = 5000,
    val maxUnpackFileBytes: Long = 20L * 1024 * 1024,
    val maxUnpackBytes: Long = 200L * 1024 * 1024,
)

/**
 * Архив (zip) в один текстовый документ для модели: список файлов с размерами и содержимое текстовых файлов.
 * Бинарные файлы (картинки, программы, библиотеки), служебные папки и слишком большие файлы пропускаются, и в списке
 * видно, что пропущено. Файлы из архива никуда не пишутся на диск: всё держится в памяти.
 * Чистый Kotlin без Android, поэтому проверяется тестом (docs/tests/kotlin_local.sh).
 */
object ZipText {
    private val SKIP_DIRS = setOf(".git", "node_modules", "build", ".gradle", ".idea", "__pycache__", ".venv", "venv")

    /** Текст для модели. name: имя архива; folder: папка агента, куда распакован архив (или null); lim: лимиты. */
    /** withContent = false: только список файлов (архив уже распакован в папку агента, файлы он читает инструментами). */
    fun toText(name: String, zip: ByteArray, folder: String? = null, lim: ZipLimits = ZipLimits(), withContent: Boolean = true): String {
        // Настоящий zip всегда начинается с «PK». Без этого ZipInputStream считает любой файл пустым архивом.
        if (zip.size < 4 || zip[0] != 'P'.code.toByte() || zip[1] != 'K'.code.toByte()) {
            return "Архив «$name» не удалось прочитать: это не zip или он повреждён. Скажи пользователю, что содержимое архива ты не видишь."
        }
        val body = StringBuilder()
        val listing = StringBuilder()
        var seen = 0          // записи-файлы, кроме папок и служебных
        var included = 0      // текстовые файлы, попавшие в документ
        var skipped = 0       // пропущенные (бинарные, большие, нечитаемые)
        var total = 0L        // несжатые байты, прочитанные из архива
        var truncated = false
        try {
            ZipInputStream(ByteArrayInputStream(zip)).use { zin ->
                while (true) {
                    val e = zin.nextEntry ?: break
                    if (e.isDirectory) continue
                    val path = e.name.replace('\\', '/')
                    if (path.split('/').any { it in SKIP_DIRS }) continue
                    seen++
                    if (seen > lim.maxEntries || total >= lim.maxTotalBytes) {
                        truncated = true
                        break
                    }
                    val room = minOf(lim.maxFileBytes.toLong(), lim.maxTotalBytes - total).toInt()
                    val raw = readEntry(zin, room)
                    if (raw == null) {
                        skipped++
                        listing.append("- ").append(path).append(" (больше ").append(kb(room)).append(", пропущен)\n")
                        continue
                    }
                    total += raw.size
                    val text = decodeText(raw)
                    if (text == null) {
                        skipped++
                        listing.append("- ").append(path).append(" (не текст, пропущен)\n")
                        continue
                    }
                    included++
                    listing.append("- ").append(path).append(" (").append(kb(raw.size)).append(")\n")
                    if (!withContent) continue
                    if (body.length < lim.maxTextChars) {
                        body.append("\n===== ").append(path).append(" =====\n").append(text).append('\n')
                    } else {
                        truncated = true
                    }
                }
            }
        } catch (_: Exception) {
            return "Архив «$name» не удалось прочитать: это не zip или он повреждён. Скажи пользователю, что содержимое архива ты не видишь."
        }
        val head = StringBuilder()
        head.append("АРХИВ «").append(name).append(if (withContent) "». Ниже список файлов и содержимое текстовых файлов.\n" else "». Ниже список файлов.\n")
        if (folder != null) {
            head.append("ПАПКА АГЕНТА: «").append(folder).append("». Архив распакован туда целиком, кроме служебных папок. ")
                .append("В режиме агента-программиста файлы открываются инструментами list_dir, read_file и search.\n")
        }
        head.append("Файлов в архиве: ").append(seen).append(if (withContent) ", текстовых передано: " else ", текстовых: ").append(included)
            .append(", пропущено: ").append(skipped).append('.')
        if (truncated) head.append(" Архив большой: часть файлов не передана.")
        head.append("\n\nСПИСОК ФАЙЛОВ:\n").append(listing)
        if (!withContent) {
            head.append("\nСодержимое файлов в сообщение не вставлено: архив уже распакован в папку агента, нужные файлы открывай инструментами read_file и search.\n")
            return head.toString()
        }
        head.append("\nСОДЕРЖИМОЕ:")
        return head.toString() + body.toString()
    }

    /** Имя папки из имени архива: без расширения, только буквы, цифры, пробел, точка, дефис и подчёркивание. */
    fun folderName(name: String): String {
        val base = name.substringBeforeLast('.', name)
        return base.replace(Regex("[^\\p{L}\\p{N} ._-]"), "_").trim().take(60).ifBlank { "archive" }
    }

    /** Распаковка в папку dest. Пути с «..» и абсолютные пропускаются (защита от выхода за папку). Возвращает число файлов. */
    fun unpack(zip: ByteArray, dest: File, lim: ZipLimits = ZipLimits()): Int {
        val root = dest.apply { mkdirs() }.canonicalFile
        var files = 0
        var entries = 0
        var total = 0L
        ZipInputStream(ByteArrayInputStream(zip)).use { zin ->
            while (true) {
                val e = zin.nextEntry ?: break
                entries++
                if (entries > lim.maxUnpackEntries) break
                val rel = safeRel(e.name) ?: continue
                if (rel.split('/').any { it in SKIP_DIRS }) continue
                val out = File(root, rel).canonicalFile
                if (!out.path.startsWith(root.path + File.separator)) continue
                if (e.isDirectory) {
                    out.mkdirs()
                    continue
                }
                out.parentFile?.mkdirs()
                val room = minOf(lim.maxUnpackFileBytes, lim.maxUnpackBytes - total)
                if (room <= 0) break
                val n = copyLimited(zin, out, room)
                if (n < 0) {
                    out.delete()
                    continue
                }
                total += n
                files++
            }
        }
        return files
    }

    private fun safeRel(name: String): String? {
        val p = name.replace('\\', '/').trimStart('/')
        if (p.isEmpty() || p.contains(':') || p.split('/').any { it == ".." }) return null
        return p
    }

    /** Копирует текущую запись в файл, но не больше limit байт; -1, если больше. */
    private fun copyLimited(zin: ZipInputStream, out: File, limit: Long): Long {
        var n = 0L
        FileOutputStream(out).use { fos ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val r = zin.read(buf)
                if (r < 0) break
                if (n + r > limit) return -1L
                fos.write(buf, 0, r)
                n += r
            }
        }
        return n
    }

    private fun kb(bytes: Int): String = if (bytes < 1024) "$bytes Б" else "${(bytes + 512) / 1024} КБ"

    /** Содержимое записи, но не больше limit байт; null, если запись больше. */
    private fun readEntry(zin: ZipInputStream, limit: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = zin.read(buf)
            if (n < 0) break
            if (out.size() + n > limit) return null
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** Текст в UTF-8, если это действительно текст (нет нулевых байтов и кодировка верная); иначе null. */
    internal fun decodeText(raw: ByteArray): String? {
        for (b in raw) if (b == 0.toByte()) return null
        return try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString()
        } catch (_: CharacterCodingException) {
            null
        }
    }
}
