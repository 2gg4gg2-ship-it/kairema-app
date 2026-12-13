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

    /** Страница из Termux: сырой файл не больше INLINE_MAX байт (ответ Termux ограничен; в JS тот же лимит). */
    const val INLINE_MAX = 200_000
    fun inlineOk(n: Int): Boolean = n in 1..INLINE_MAX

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

/** Шаг игры: нажатие в точке, клавиша, пауза или кадр. */
sealed class ShotStep {
    data class Tap(val x: Int, val y: Int) : ShotStep()
    data class Key(val k: String) : ShotStep()
    data class Wait(val ms: Int) : ShotStep()
    object Frame : ShotStep()
}

/** Разбор шагов игры: строка вида "tap:120,300;key:Enter;wait:500;shot". Лимиты: до 30 шагов, до 6 кадров, пауза до 15 с. */
object ShotSteps {
    const val STEPS_MAX = 30
    const val FRAMES_MAX = 6
    const val WAIT_TOTAL_MAX = 15000
    const val STEP_GAP_MS = 120L
    private val keyOk = Regex("^[A-Za-z0-9]{1,12}$")

    fun parse(s: String): List<ShotStep>? {
        val parts = s.split(';').map { it.trim() }.filter { it.isNotEmpty() }
        if (parts.isEmpty() || parts.size > STEPS_MAX) return null
        val out = ArrayList<ShotStep>()
        var frames = 0
        var waits = 0
        for (p in parts) {
            val st: ShotStep = when {
                p == "shot" -> { frames++; ShotStep.Frame }
                p.startsWith("tap:") -> {
                    val xy = p.removePrefix("tap:").split(',')
                    if (xy.size != 2) return null
                    val x = xy[0].trim().toIntOrNull() ?: return null
                    val y = xy[1].trim().toIntOrNull() ?: return null
                    if (x !in 0..1080 || y !in 0..1920) return null
                    ShotStep.Tap(x, y)
                }
                p.startsWith("key:") -> {
                    val k = p.removePrefix("key:")
                    if (!keyOk.matches(k)) return null
                    ShotStep.Key(k)
                }
                p.startsWith("wait:") -> {
                    val ms = p.removePrefix("wait:").toIntOrNull() ?: return null
                    if (ms !in 0..3000) return null
                    waits += ms
                    ShotStep.Wait(ms)
                }
                else -> return null
            }
            out.add(st)
        }
        if (frames > FRAMES_MAX || waits > WAIT_TOTAL_MAX) return null
        return out
    }

    /** Нажатие: pointer/mouse-события в точке (как палец на экране). Координаты уже проверены как числа. */
    fun tapScript(x: Int, y: Int): String =
        "(function(x,y){var el=document.elementFromPoint(x,y)||document.body;" +
        "var o={bubbles:true,cancelable:true,clientX:x,clientY:y,view:window};var P=window.PointerEvent||MouseEvent;" +
        "['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(n){" +
        "el.dispatchEvent(new (n.indexOf('pointer')===0?P:MouseEvent)(n,o))})})($x,$y);"

    /** Клавиша: keydown/keyup на окне, документе и активном элементе. Имя проверено (только латиница и цифры). */
    fun keyScript(k: String): String {
        val kk = if (k == "Space") " " else k
        return "(function(k){['keydown','keyup'].forEach(function(n){" +
            "var o={key:k,code:k,bubbles:true,cancelable:true};" +
            "[window,document,document.activeElement||document.body].forEach(function(t){t.dispatchEvent(new KeyboardEvent(n,o))})})})('$kk');"
    }
}
