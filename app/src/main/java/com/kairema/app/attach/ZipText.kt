package com.kairema.app.attach

import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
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
    /** Размер самого архива, который принимаем. Архив пишется на диск потоком, в памяти целиком не держится. */
    val maxZipBytes: Long = 120L * 1024 * 1024,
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

    /** Итоги распаковки: что сохранено, что пропущено и почему. */
    data class UnpackResult(
        val files: Int,
        val bytes: Long,
        /** Служебные папки (node_modules, .git и т.д.) и число записей в каждой. Они не распаковываются. */
        val skipped: Map<String, Int>,
        /** Файлов больше maxUnpackFileBytes. */
        val tooBig: Int,
        /** Сработал лимит записей или общего объёма: часть архива не распакована. */
        val stopped: Boolean,
    )

    /** Распаковка в папку dest из байтов. Пути с «..» и абсолютные пропускаются. Возвращает число файлов. */
    fun unpack(zip: ByteArray, dest: File, lim: ZipLimits = ZipLimits()): Int =
        unpackStream(ByteArrayInputStream(zip), dest, lim).files

    /** Распаковка архива из файла: архив не читается в память целиком. Так распаковываются zip из телефона. */
    fun unpackFile(zip: File, dest: File, lim: ZipLimits = ZipLimits()): UnpackResult =
        FileInputStream(zip).use { unpackStream(it, dest, lim) }

    private fun unpackStream(input: InputStream, dest: File, lim: ZipLimits): UnpackResult {
        val root = dest.apply { mkdirs() }.canonicalFile
        var files = 0
        var entries = 0
        var total = 0L
        var tooBig = 0
        var stopped = false
        val skipped = LinkedHashMap<String, Int>()
        ZipInputStream(BufferedInputStream(input)).use { zin ->
            while (true) {
                val e = zin.nextEntry ?: break
                entries++
                if (entries > lim.maxUnpackEntries) {
                    stopped = true
                    break
                }
                val rel = safeRel(e.name) ?: continue
                val service = rel.split('/').firstOrNull { it in SKIP_DIRS }
                if (service != null) {
                    skipped[service] = (skipped[service] ?: 0) + 1
                    continue
                }
                val out = File(root, rel).canonicalFile
                if (!out.path.startsWith(root.path + File.separator)) continue
                if (e.isDirectory) {
                    out.mkdirs()
                    continue
                }
                out.parentFile?.mkdirs()
                val room = minOf(lim.maxUnpackFileBytes, lim.maxUnpackBytes - total)
                if (room <= 0) {
                    stopped = true
                    break
                }
                val n = copyLimited(zin, out, room)
                if (n < 0) {
                    out.delete()
                    tooBig++
                    continue
                }
                total += n
                files++
            }
        }
        return UnpackResult(files, total, skipped, tooBig, stopped)
    }

    /**
     * Текст для модели про архив, распакованный в папку агента: что распаковано, что пропущено и структура.
     * Содержимое файлов сюда не входит: модель открывает нужные файлы инструментами агента.
     */
    fun workspaceText(name: String, folder: String, dir: File, r: UnpackResult, maxLines: Int = 120): String {
        val sb = StringBuilder()
        sb.append("АРХИВ «").append(name).append("» распакован в папку агента.\n")
        sb.append("ПАПКА АГЕНТА: «").append(folder).append("». Это корень архива: пути в инструментах ")
            .append("(list_dir, read_file, search) считаются от неё, например src/Main.kt, а для корня путь «.».\n")
        sb.append("Файлов: ").append(r.files).append(", размер ").append(sizeText(r.bytes)).append('.')
        if (r.skipped.isNotEmpty()) {
            sb.append(" Служебные папки не распакованы: ")
                .append(r.skipped.entries.joinToString(", ") { "${it.key} (${it.value} записей)" }).append('.')
        }
        if (r.tooBig > 0) sb.append(" Слишком большие файлы пропущены: ").append(r.tooBig).append('.')
        if (r.stopped) sb.append(" Достигнут лимит распаковки: часть архива не попала в папку.")
        sb.append("\n\nСТРУКТУРА:\n").append(overview(dir, maxLines))
        sb.append("\nФайлы в сообщение не вставлены. Открывай их инструментами: list_dir для папок, ")
            .append("read_file с диапазоном start/end для больших файлов, search для поиска по всему архиву.\n")
        return sb.toString()
    }

    /** Дерево распакованной папки: папки с числом файлов (до 3 уровней), файлы первых двух уровней. Не больше maxLines строк. */
    fun overview(root: File, maxLines: Int = 120): String {
        val out = StringBuilder()
        var lines = 0
        var cut = false
        fun walk(dir: File, depth: Int) {
            val kids = dir.listFiles()?.sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() })) ?: return
            for (k in kids) {
                if (lines >= maxLines) {
                    cut = true
                    return
                }
                val ind = "  ".repeat(depth)
                if (k.isDirectory) {
                    out.append(ind).append(k.name).append("/ (").append(countFiles(k)).append(" файлов)\n")
                    lines++
                    if (depth < 2) walk(k, depth + 1)
                } else if (depth <= 1) {
                    out.append(ind).append(k.name).append(" (").append(sizeText(k.length())).append(")\n")
                    lines++
                }
            }
        }
        walk(root, 0)
        if (cut) out.append("…список обрезан: открывай папки инструментом list_dir\n")
        return out.toString()
    }

    private fun countFiles(dir: File): Int = dir.walkTopDown().count { it.isFile }

    private fun sizeText(bytes: Long): String = when {
        bytes < 1024 -> "$bytes Б"
        bytes < 1024L * 1024 -> "${(bytes + 512) / 1024} КБ"
        else -> "${bytes / (1024L * 1024)},${(bytes % (1024L * 1024)) * 10 / (1024L * 1024)} МБ"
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
