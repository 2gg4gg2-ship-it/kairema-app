package com.kairema.app.github

import com.kairema.app.update.UpdateRules
import java.io.File

/** Правила GitHub без Android: разбор адреса репозитория, имя папки, перенос папки из архива. Проверяются тестами (GithubRulesTest). */
object GithubRules {
    /** Архив больше этого размера (байт) не скачивается. */
    const val MAX_ZIP_BYTES = 80L * 1024 * 1024

    /**
     * Принимает «владелец/репо», https://github.com/владелец/репо (с хвостом /tree/… и .git) и git@github.com:владелец/репо.git.
     * Возвращает «владелец/репо» или null, если адрес не похож на репозиторий GitHub.
     */
    fun parseRepo(input: String): String? {
        val s0 = input.trim()
        if (s0.isEmpty() || s0.length > 300) return null
        var s = s0.substringBefore('?').substringBefore('#')
        var fromUrl = false
        for (p in listOf("https://github.com/", "http://github.com/", "github.com/", "git@github.com:")) {
            if (s.startsWith(p, ignoreCase = true)) { s = s.substring(p.length); fromUrl = true; break }
        }
        val parts = s.trimEnd('/').split('/').filter { it.isNotEmpty() }.toMutableList()
        if (parts.size < 2 || (!fromUrl && parts.size != 2)) return null
        parts[1] = parts[1].removeSuffix(".git")
        val repo = parts[0] + "/" + parts[1]
        return if (UpdateRules.repoOk(repo)) repo else null
    }

    /** Имя папки в песочнице: латиница, цифры, точка, дефис, подчёркивание; без ведущих точек. */
    fun folderName(repo: String): String {
        val name = repo.substringAfter('/').replace(Regex("[^A-Za-z0-9._-]"), "_").take(60).trimStart('.')
        return if (name.isEmpty()) "repo" else name
    }

    /**
     * Архив GitHub кладёт все файлы в одну папку «владелец-репо-хеш». Переносит её содержимое в dest.
     * Если верхней папки нет, переносит всё как есть. Временная папка src удаляется. Возвращает число записей верхнего уровня.
     */
    fun moveTopFolder(src: File, dest: File): Int {
        val kids = src.listFiles()?.toList().orEmpty()
        val from = if (kids.size == 1 && kids[0].isDirectory) kids[0].listFiles()?.toList().orEmpty() else kids
        dest.mkdirs()
        var n = 0
        for (f in from) {
            val to = File(dest, f.name)
            if (!f.renameTo(to)) {
                if (f.isDirectory) f.copyRecursively(to, overwrite = true) else f.copyTo(to, overwrite = true)
                f.deleteRecursively()
            }
            n++
        }
        src.deleteRecursively()
        return n
    }
}
