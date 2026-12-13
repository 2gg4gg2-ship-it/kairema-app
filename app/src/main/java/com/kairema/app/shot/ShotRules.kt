package com.kairema.app.shot

import java.io.File
import java.net.URI

/**
 * Правила снимков страниц без Android: размеры, путь к HTML внутри песочницы и адреса, которые страница снимка может открыть.
 * Проверяются тестами (ShotRulesTest).
 */
object ShotRules {
    fun clampW(w: Int): Int = w.coerceIn(160, 1080)
    fun clampH(h: Int): Int = h.coerceIn(160, 1920)
    fun clampWait(ms: Int): Int = ms.coerceIn(0, 4000)

    fun isHtml(name: String): Boolean = name.endsWith(".html", ignoreCase = true) || name.endsWith(".htm", ignoreCase = true)

    /**
     * HTML-файл для снимка: папка проекта dir (относительно корня песочницы root, или абсолютный путь внутри него) и путь path внутри папки.
     * Запрещены «..», абсолютный path и любой выход за корень, в том числе через симлинк. Возвращает канонический файл или null.
     */
    fun safeFile(root: File, dir: String, path: String): File? {
        if (path.isBlank() || path.startsWith("/") || path.startsWith("\\") || path.contains("..") || path.contains('\u0000')) return null
        val rc = try { root.canonicalFile } catch (e: Exception) { return null }
        val base = if (dir.startsWith("/")) File(dir) else File(root, dir)
        val f = try { File(base, path).canonicalFile } catch (e: Exception) { return null }
        if (!f.path.startsWith(rc.path + File.separator)) return null
        return if (f.isFile && isHtml(f.name)) f else null
    }

    /**
     * Разрешённый адрес для страницы снимка: файлы только внутри корня песочницы и встроенные data:. Всё остальное запрещено:
     * сеть (http, https), content:, файлы вне песочницы.
     */
    fun allowedUrl(url: String, root: File): Boolean {
        if (url.startsWith("data:", ignoreCase = true)) return true
        val u = try { URI(url) } catch (e: Exception) { return false }
        if (u.scheme?.lowercase() != "file") return false
        val path = u.path ?: return false
        val f = try { File(path).canonicalFile } catch (e: Exception) { return false }
        val rc = try { root.canonicalFile } catch (e: Exception) { return false }
        return f == rc || f.path.startsWith(rc.path + File.separator)
    }
}
