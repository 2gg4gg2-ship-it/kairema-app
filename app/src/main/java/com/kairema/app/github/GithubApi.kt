package com.kairema.app.github

import com.kairema.app.attach.ZipText
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Подключение репозиториев GitHub (только чтение): список репозиториев токена и скачивание архива ветки по умолчанию
 * в папку агента песочницы (filesDir/work/kairema-work/<имя>). Токен хранится в Keystore под ключом [KEY]; в JS не передаётся
 * и в ответах и ошибках не возвращается. Отправки изменений в GitHub здесь нет.
 */
object GithubApi {
    const val KEY = "github-token"

    private fun req(url: String, token: String): Request = Request.Builder().url(url)
        .header("Authorization", "Bearer $token")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", "Kairema")
        .build()

    private fun checkCode(code: Int) {
        when {
            code == 401 -> throw IllegalStateException("GitHub не принял токен (401). Проверьте, что он не просрочен.")
            code == 403 -> throw IllegalStateException("GitHub отказал (403): у токена нет доступа к репозиторию или исчерпан лимит запросов.")
            code == 404 -> throw IllegalStateException("Репозиторий не найден или токен его не видит (404).")
            code !in 200..299 -> throw IllegalStateException("GitHub ответил $code.")
        }
    }

    /** JSON-массив до 100 репозиториев, которые видит токен: [{full_name, private, default_branch}]. */
    fun listRepos(http: OkHttpClient, token: String): String {
        http.newCall(req("https://api.github.com/user/repos?per_page=100&sort=updated", token)).execute().use { r ->
            checkCode(r.code)
            val arr = JSONArray(r.body?.string() ?: "[]")
            val out = JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val name = o.optString("full_name")
                if (GithubRules.parseRepo(name) == null) continue
                out.put(JSONObject().put("full_name", name).put("private", o.optBoolean("private")).put("default_branch", o.optString("default_branch")))
            }
            return out.toString()
        }
    }

    /**
     * Скачивает архив репозитория и распаковывает его в папку агента. Возвращает JSON {dir, files, stopped};
     * dir — путь относительно $HOME песочницы (kairema-work/<имя>), его агент использует как папку проекта.
     */
    fun clone(http: OkHttpClient, token: String, repo: String, filesDir: File, cacheDir: File): String {
        val full = GithubRules.parseRepo(repo)
            ?: throw IllegalStateException("Нужен адрес вида владелец/репозиторий или ссылка на github.com.")
        val stamp = System.currentTimeMillis()
        val zip = File(cacheDir, "gh-$stamp.zip")
        val tmp = File(cacheDir, "gh-$stamp-unpack")
        try {
            download(http, token, full, zip)
            val res = ZipText.unpackFile(zip, tmp)
            val root = File(filesDir, "work/kairema-work")
            val base = GithubRules.folderName(full)
            var dir = File(root, base)
            if (dir.exists()) dir = File(root, base + "-" + (stamp % 100000))
            GithubRules.moveTopFolder(tmp, dir)
            return JSONObject().put("dir", "kairema-work/" + dir.name).put("files", res.files).put("stopped", res.stopped).toString()
        } finally {
            zip.delete()
            tmp.deleteRecursively()
        }
    }

    private fun download(http: OkHttpClient, token: String, repo: String, dest: File) {
        http.newCall(req("https://api.github.com/repos/$repo/zipball", token)).execute().use { r ->
            checkCode(r.code)
            val body = r.body ?: throw IllegalStateException("GitHub вернул пустой ответ.")
            if (body.contentLength() > GithubRules.MAX_ZIP_BYTES) throw IllegalStateException("Репозиторий больше 80 МБ: не скачиваю.")
            var total = 0L
            body.byteStream().use { ins ->
                dest.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = ins.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > GithubRules.MAX_ZIP_BYTES) throw IllegalStateException("Репозиторий больше 80 МБ: скачивание остановлено.")
                        out.write(buf, 0, n)
                    }
                }
            }
            if (total < 22) throw IllegalStateException("GitHub вернул пустой архив.")
        }
    }
}
