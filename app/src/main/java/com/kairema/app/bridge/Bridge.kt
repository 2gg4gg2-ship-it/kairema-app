package com.kairema.app.bridge

import com.kairema.app.host.WebHost
import android.content.Context
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.kairema.app.search.GenericSearch
import com.kairema.app.search.WebRelevance
import com.kairema.app.data.SecureKeys
import com.kairema.app.service.KeepAliveService
import com.kairema.app.service.Notifier
import com.kairema.app.share.Share
import com.kairema.app.share.Inbox
import com.kairema.app.terminal.Shell
import com.kairema.app.terminal.TermuxRunner
import com.kairema.app.update.Updater
import com.kairema.app.github.GithubApi
import com.kairema.app.shot.Shot
import com.kairema.app.shot.ShotRules
import com.kairema.app.shot.ShotSteps
import com.kairema.app.verify.VerifyRules
import java.io.File
import com.kairema.app.share.ShareFiles
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import com.kairema.app.remote.RemoteRules
import com.kairema.app.remote.RemoteServer
import com.kairema.app.remote.WatchJournal
import com.kairema.app.remote.WatchProfile
import com.kairema.app.remote.WatchService
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Мост между интерфейсом (JS) и нативным кодом.
 * Интерфейс передаёт только id провайдера, сам ключ читается здесь из Keystore.
 * Поддерживаются OpenAI-совместимые API и Anthropic.
 */
/** Сколько ждём первый кусок ответа модели, прежде чем отменить запрос и повторить. */
private const val FIRST_BYTE_SEC = 25L
/** Всего попыток, если модель молчит. */
private const val FIRST_TRIES = 3

class Bridge(private val ctx: Context, private val web: WebView) {

    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .build()
    // Ответ модели может молчать долго (размышления, поиск на стороне провайдера): для запроса чата ждём до 30 минут между кусками.
    // Если модель всё ещё думает, соединение не рвём; остановить можно кнопкой «Стоп».
    private val httpLong = http.newBuilder().readTimeout(1800, TimeUnit.SECONDS).build()
    // Быстрый клиент для проверки ключа и списка моделей: если провайдер молчит, пользователь не ждёт минутами.
    private val fastHttp = http.newBuilder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .build()
    private val pool = Executors.newCachedThreadPool()
    /** Таймер ожидания первого куска и строка статуса «жду ответ». */
    private val watchdog = Executors.newScheduledThreadPool(2)
    /** Начало ответа для уведомления «ответ готов»: только основные ответы чата (в запросе notify=1). */
    private val previews = ConcurrentHashMap<String, StringBuilder>()
    private val calls = ConcurrentHashMap<String, Call>()
    private val sh = Shell(ctx)
    private val tm = TermuxRunner(ctx)
    private val sx = Share(ctx)

    /** Агент: уведомление «ждёт разрешения» или «закончил» (показывается только если приложение свёрнуто). */
    @JavascriptInterface
    fun agentNotify(t: String, title: String, text: String) {
        if (!Guard.ok(t)) return
        Notifier.done(ctx, title.take(80), text.replace(Regex("\\s+"), " ").trim().take(180))
    }

    /** Агент: держит службу переднего плана весь прогон (между шагами модели и команд), on = true начать, false закончить. */
    private var agentKeep = false

    @JavascriptInterface
    fun agentKeep(t: String, on: Boolean) {
        if (!Guard.ok(t)) return
        synchronized(this) {
            if (on && !agentKeep) { agentKeep = true; KeepAliveService.begin(ctx) }
            else if (!on && agentKeep) { agentKeep = false; KeepAliveService.end(ctx) }
        }
    }

    /** Звуки событий (SoundPool): name = send | done | error, level = 1 (тихие) или 2 (обычные). Первым идёт токен: см. Guard. */
    @JavascriptInterface
    fun sound(t: String, name: String, level: Int) {
        if (!Guard.ok(t)) return
        try {
            com.kairema.app.sound.SoundPlayer.play(ctx, name, level)
        } catch (_: Exception) {
        }
    }

    /** Вибро: name = tick | send | done | error, level = 1 (лёгкая), 2 (обычная) или 3 (сильная). Первым идёт токен: см. Guard. */
    @JavascriptInterface
    fun haptic(t: String, name: String, level: Int) {
        if (!Guard.ok(t)) return
        try {
            val v: android.os.Vibrator = if (android.os.Build.VERSION.SDK_INT >= 31) {
                (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as android.os.VibratorManager).defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
            }
            if (!v.hasVibrator()) return
            val k = when (level) { 1 -> 0.55; 2 -> 1.0; else -> 1.35 }
            fun a(x: Int) = (x * k).toInt().coerceIn(1, 255)
            val e = when (name) {
                "send" -> android.os.VibrationEffect.createOneShot(12, a(90))
                "done" -> android.os.VibrationEffect.createWaveform(longArrayOf(0, 16, 70, 22), intArrayOf(0, a(110), 0, a(190)), -1)
                "error" -> android.os.VibrationEffect.createWaveform(longArrayOf(0, 40, 60, 40), intArrayOf(0, a(220), 0, a(220)), -1)
                else -> android.os.VibrationEffect.createOneShot(9, a(70))
            }
            v.vibrate(e)
        } catch (_: Exception) {
        }
    }

    /** Поворот экрана: приложение всегда вертикальное, горизонтально только предпросмотр игры (mode = "landscape"). */
    @JavascriptInterface
    fun setOrientation(mode: String) {
        val a = WebHost.activity ?: return
        a.runOnUiThread {
            a.requestedOrientation = if (mode == "landscape")
                android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        }
    }

    /** Копия текста в буфер обмена Android. */
    @JavascriptInterface
    fun copyText(text: String): Boolean = sx.copy(text)

    /** «Поделиться» текстом: системный список приложений (Telegram и др.). */
    @JavascriptInterface
    fun shareText(title: String, text: String) = sx.text(title, text)

    /** «Поделиться» файлом (.md, .html, .csv и т.д.). */
    @JavascriptInterface
    fun shareFile(name: String, mime: String, content: String): Boolean = sx.file(name, mime, content)

    /** Сохранение файла в «Загрузки» (Android 10+), иначе false. */
    @JavascriptInterface
    fun saveFile(name: String, mime: String, content: String): Boolean = sx.save(name, mime, content)

    /** PDF: системный диалог печати со строкой «Сохранить как PDF». */
    @JavascriptInterface
    fun printHtml(title: String, html: String) = sx.print(title, html)

    // Методы, помеченные Guard, первым аргументом получают токен приложения (см. Guard.kt).
    @JavascriptInterface
    fun saveKey(t: String, id: String, key: String) {
        if (!Guard.ok(t)) return
        SecureKeys.save(ctx, id, key)
    }

    /** Профиль для часов: {"providers":[{id,name,url,model}],"memory","web"}. Ключи сюда не передаются. */
    @JavascriptInterface
    fun setWatchProfile(t: String, json: String) {
        if (!Guard.ok(t)) return
        WatchProfile.save(ctx, json)
    }

    /** Состояние для экрана «Часы»: служба, токен, порт, есть ли профиль. Защищено токеном моста. */
    @JavascriptInterface
    fun watchStatus(t: String): String {
        if (!Guard.ok(t)) return "{}"
        return JSONObject()
            .put("service", WatchService.running)
            .put("token", RemoteServer.token(ctx))
            .put("port", RemoteRules.PORT)
            .put("profile", WatchProfile.load(ctx) != null)
            .put("server", RemoteServer.status())
            .toString()
    }

    /** Тумблер «Постоянная фоновая служба для часов». */
    @JavascriptInterface
    fun watchService(t: String, on: Boolean): Boolean {
        if (!Guard.ok(t)) return false
        if (on) WatchService.start(ctx) else WatchService.stop(ctx)
        return true
    }

    /** Журнал запросов с часов (последние 50) как JSON-массив. */
    @JavascriptInterface
    fun watchJournal(t: String): String = if (Guard.ok(t)) WatchJournal.all(ctx) else "[]"

    /** Запуск моста Telegram в Termux: фоновый процесс и wake-lock. Результат приходит асинхронно, в лог Termux. */
    @JavascriptInterface
    fun startTelegramBridge(t: String): String {
        if (!Guard.ok(t)) return "нет доступа"
        val cmd = "termux-wake-lock; nohup python3 \$HOME/telegram_bridge.py > \$HOME/telegram_bridge.log 2>&1 &"
        TermuxRunner(ctx).run("tg-bridge-" + System.currentTimeMillis(), cmd, 30L, { }, { })
        return "Команда отправлена в Termux. Лог моста: ~/telegram_bridge.log"
    }

    /** Резервная копия: ключи указанных провайдеров как JSON {id: ключ}. Шифрует и сохраняет их интерфейс, только если владелец это включил. */
    @JavascriptInterface
    fun keysExport(t: String, ids: String): String {
        if (!Guard.ok(t)) return "{}"
        val out = JSONObject()
        val a = try { JSONArray(ids) } catch (e: Exception) { return "{}" }
        for (i in 0 until minOf(a.length(), 200)) {
            val id = a.optString(i)
            if (id.isNotEmpty()) SecureKeys.load(ctx, id)?.let { out.put(id, it) }
        }
        return out.toString()
    }

    /** Восстановление копии: кладёт ключи в Keystore, но не перезаписывает уже имеющиеся. Возвращает JSON-массив id, которые добавлены. */
    @JavascriptInterface
    fun keysImport(t: String, json: String): String {
        if (!Guard.ok(t)) return "[]"
        val added = JSONArray()
        val o = try { JSONObject(json) } catch (e: Exception) { return "[]" }
        val ks = o.keys()
        var n = 0
        while (ks.hasNext() && n < 200) {
            val id = ks.next()
            n++
            val key = o.optString(id)
            if (key.isEmpty() || !Regex("[A-Za-z0-9._-]{1,64}").matches(id)) continue
            if (SecureKeys.load(ctx, id) != null) continue
            SecureKeys.save(ctx, id, key)
            added.put(id)
        }
        return added.toString()
    }

    @JavascriptInterface
    fun deleteKey(t: String, id: String) {
        if (!Guard.ok(t)) return
        SecureKeys.delete(ctx, id)
    }

    /** Забрать текст, принятый из «Поделиться» другого приложения (JSON или пустая строка). */
    @JavascriptInterface
    fun inboxTake(t: String): String = if (Guard.ok(t)) Inbox.take() else ""

    @JavascriptInterface
    fun hasKey(id: String): Boolean = SecureKeys.load(ctx, id) != null

    @JavascriptInterface
    fun cancel(reqId: String) {
        calls.remove(reqId)?.cancel()
        sh.cancel(reqId)
        tm.cancel(reqId)
    }

    /** Команда в Termux. Результат приходит целиком после завершения, в конце метка кода выхода. */
    @JavascriptInterface
    fun termux(t: String, reqId: String, cmd: String, timeoutSec: Int) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        tm.run(reqId, cmd, timeoutSec.toLong(), { push(reqId, it) }, { done(reqId, it) })
    }

    /** Показывает системное окно запроса разрешения для Termux. */
    @JavascriptInterface
    fun termuxRequestPermission(t: String) {
        if (!Guard.ok(t)) return
        tm.requestPermission()
    }

    /** Проверка Termux: JSON с полями installed и permission. */
    @JavascriptInterface
    fun termuxStatus(t: String): String = if (Guard.ok(t)) tm.status() else "{}"

    /** 0.66.2: открыть Termux на экране (для шага «Открыть Termux» в проверке). Только запуск приложения, команд не шлёт. */
    @JavascriptInterface
    fun termuxOpen(t: String) {
        if (!Guard.ok(t)) return
        try {
            val i = ctx.packageManager.getLaunchIntentForPackage("com.termux") ?: return
            i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
        } catch (e: Exception) {
        }
    }

    /** Команда в оболочке Android. Вывод идёт кусками, в конце метка кода выхода. */
    @JavascriptInterface
    fun shell(t: String, reqId: String, cmd: String, timeoutSec: Int) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        sh.run(reqId, cmd, timeoutSec.toLong(), { push(reqId, it) }, { done(reqId, it) })
    }

    /** Проверка ключа и модели: открываем поток ответа, смотрим код и сразу закрываем. */
    @JavascriptInterface
    fun verify(t: String, reqId: String, provider: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        pool.execute {
            try {
                val msgs = JSONArray().put(JSONObject().put("role", "user").put("content", "ping"))
                open(reqId, JSONObject(provider), msgs, 16, fast = true).use { resp ->
                    if (resp.isSuccessful) done(reqId, null) else done(reqId, errorText(resp))
                }
            } catch (e: Exception) {
                // Список моделей уже получен, значит ключ принят. Если выбранная модель молчит, так и говорим.
                val text = if (e is java.net.SocketTimeoutException) {
                    "ключ принят, но модель не ответила за 45 секунд. Выберите другую модель из списка"
                } else {
                    netError(e)
                }
                done(reqId, text)
            }
        }
    }

    /** Проверка ключа и список моделей, доступных по нему. Ответ: JSON-массив id одним куском. */
    @JavascriptInterface
    fun models(t: String, reqId: String, provider: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        pool.execute {
            try {
                push(reqId, fetchModels(reqId, JSONObject(provider)))
                done(reqId, null)
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** GitHub: репозитории, которые видит токен (JSON-массив). Токен берётся из Keystore и в JS не попадает. */
    @JavascriptInterface
    fun ghList(t: String, reqId: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        pool.execute {
            try {
                val token = SecureKeys.load(ctx, GithubApi.KEY) ?: throw IllegalStateException("Сначала сохраните токен GitHub.")
                push(reqId, GithubApi.listRepos(http, token))
                done(reqId, null)
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** GitHub: скачать репозиторий в папку агента kairema-work/<имя> (только чтение). Ответ: JSON {dir, files, stopped}. */
    @JavascriptInterface
    fun ghClone(t: String, reqId: String, repo: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        pool.execute {
            try {
                val token = SecureKeys.load(ctx, GithubApi.KEY) ?: throw IllegalStateException("Сначала сохраните токен GitHub.")
                push(reqId, GithubApi.clone(httpLong, token, repo, ctx.filesDir, ctx.cacheDir))
                done(reqId, null)
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** Снимок HTML-файла агента: JPEG в base64 одним куском. dir — папка проекта в песочнице, path — файл внутри неё. */
    @JavascriptInterface
    fun shot(t: String, reqId: String, dir: String, path: String, width: Int, height: Int, waitMs: Int) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        val root = File(ctx.filesDir, "work")
        val file = ShotRules.safeFile(root, dir, path)
        if (file == null) {
            done(reqId, "файл не найден в папке агента или это не HTML")
            return
        }
        Shot.capture(ctx, root, file, ShotRules.clampW(width), ShotRules.clampH(height), ShotRules.clampWait(waitMs)) { b64, err ->
            finishShot(reqId, b64, err)
        }
    }

    /** Страница, которую агент прислал из Termux (base64): кладём во временный файл. Ответ null: причина уже отправлена. */
    private fun writeInline(reqId: String, html64: String): File? {
        val bytes = try { android.util.Base64.decode(html64, android.util.Base64.DEFAULT) } catch (e: IllegalArgumentException) { null }
        if (bytes == null || !ShotRules.inlineOk(bytes.size)) {
            done(reqId, "файл из Termux не читается или больше ${ShotRules.INLINE_MAX / 1000} КБ")
            return null
        }
        val root = File(ctx.cacheDir, "shot-inline")
        val file = File(root, "s" + System.nanoTime() + ".html")
        try {
            root.mkdirs()
            file.writeBytes(bytes)
        } catch (e: java.io.IOException) {
            done(reqId, "не удалось сохранить страницу для снимка")
            return null
        }
        return file
    }

    @JavascriptInterface
    fun shotInline(t: String, reqId: String, html64: String, width: Int, height: Int, waitMs: Int) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        val file = writeInline(reqId, html64) ?: return
        Shot.capture(ctx, file.parentFile!!, file, ShotRules.clampW(width), ShotRules.clampH(height), ShotRules.clampWait(waitMs)) { b64, err ->
            file.delete()
            finishShot(reqId, b64, err)
        }
    }

    /** Игра в папке агента: шаги (tap:x,y; key:Имя; wait:мс; shot). Ответ: кадры JPEG base64, по одному в строке. */
    @JavascriptInterface
    fun shotPlay(t: String, reqId: String, dir: String, path: String, width: Int, height: Int, waitMs: Int, steps: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        val root = File(ctx.filesDir, "work")
        val file = ShotRules.safeFile(root, dir, path)
        if (file == null) {
            done(reqId, "файл не найден в папке агента или это не HTML")
            return
        }
        playSteps(reqId, root, file, width, height, waitMs, steps) {}
    }

    /** Игра из Termux: та же страница, что и в shotInline, но с шагами. */
    @JavascriptInterface
    fun shotInlinePlay(t: String, reqId: String, html64: String, width: Int, height: Int, waitMs: Int, steps: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        val file = writeInline(reqId, html64) ?: return
        playSteps(reqId, file.parentFile!!, file, width, height, waitMs, steps) { file.delete() }
    }

    private fun playSteps(reqId: String, root: File, file: File, width: Int, height: Int, waitMs: Int, steps: String, after: () -> Unit) {
        val list = ShotSteps.parse(steps)
        if (list == null) {
            done(reqId, "шаги игры записаны неверно: нужны tap:x,y; key:Имя; wait:мс; shot; не больше 30 шагов, 6 кадров, пауза 15 с")
            after()
            return
        }
        Shot.play(ctx, root, file, ShotRules.clampW(width), ShotRules.clampH(height), ShotRules.clampWait(waitMs), list) { frames, err ->
            after()
            if (frames != null && frames.isNotEmpty()) {
                push(reqId, frames.joinToString("\n"))
                done(reqId, null)
            } else {
                done(reqId, err ?: "кадров не получилось")
            }
        }
    }

    private fun finishShot(reqId: String, b64: String?, err: String?) {
        if (b64 != null) {
            push(reqId, b64)
            done(reqId, null)
        } else {
            done(reqId, err ?: "снимок не получился")
        }
    }

    /** Проверка обновления: последний релиз репозитория на GitHub. Ответ: JSON одним куском. */
    @JavascriptInterface
    fun updCheck(t: String, reqId: String, repo: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        pool.execute {
            try {
                push(reqId, Updater.latest(http, repo))
                done(reqId, null)
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** Скачать APK из релиза и открыть установку. Куски: "p:скачано/всего" (прогресс), в конце "ok" или "perm". */
    @JavascriptInterface
    fun updInstall(t: String, reqId: String, repo: String, url: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        pool.execute {
            try {
                val dest = java.io.File(java.io.File(ctx.cacheDir, ShareFiles.DIR), Updater.FILE)
                val client = http.newBuilder().readTimeout(120, TimeUnit.SECONDS).build()
                Updater.download(client, repo, url, dest, { calls[reqId] = it }) { d, tot -> push(reqId, "p:$d/$tot") }
                push(reqId, Updater.install(ctx, dest))
                done(reqId, null)
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /**
     * Универсальный HTTP-запрос для агента: чтение веб-страниц (web_fetch) и MCP-серверы.
     * opts: {url, method GET|POST|DELETE, headers{}, body, ctype, keyId "mcp-…" (токен из Keystore уходит заголовком Authorization), max байт}.
     * Ответ одним куском JSON: {status, ctype, session (Mcp-Session-Id), body, cut}. Ошибки HTTP возвращаются как status, решает интерфейс.
     */
    @JavascriptInterface
    fun httpReq(t: String, reqId: String, opts: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        pool.execute {
            try {
                val o = JSONObject(opts)
                val url = o.getString("url").trim()
                if (!HttpRules.allowedUrl(url)) throw IllegalArgumentException("адрес не поддерживается (нужен http или https)")
                val method = o.optString("method", "GET").uppercase()
                if (!HttpRules.allowedMethod(method)) throw IllegalArgumentException("метод не поддерживается")
                val rb = Request.Builder().url(url).header("User-Agent", "Kairema-agent")
                val hs = o.optJSONObject("headers")
                if (hs != null) {
                    val ks = hs.keys()
                    while (ks.hasNext()) {
                        val k = ks.next()
                        if (HttpRules.headerOk(k)) rb.header(k, hs.optString(k))
                    }
                }
                val kid = o.optString("keyId", "")
                if (kid.isNotEmpty()) {
                    if (!HttpRules.keyIdOk(kid)) throw IllegalArgumentException("неверный идентификатор токена")
                    val key = SecureKeys.load(ctx, kid) ?: throw IllegalStateException("токен сервера не найден на устройстве")
                    rb.header("Authorization", "Bearer $key")
                }
                when (method) {
                    "POST" -> rb.post(o.optString("body", "").toRequestBody(o.optString("ctype", "application/json").toMediaType()))
                    "DELETE" -> rb.delete()
                    else -> rb.get()
                }
                val max = HttpRules.clampMax(o.optInt("max", 400000))
                val client = http.newBuilder().readTimeout(60, TimeUnit.SECONDS).build()
                val call = client.newCall(rb.build())
                calls[reqId] = call
                call.execute().use { resp ->
                    val buf = java.io.ByteArrayOutputStream()
                    var cut = false
                    resp.body?.byteStream()?.use { s ->
                        val chunk = ByteArray(8192)
                        while (true) {
                            val n = s.read(chunk)
                            if (n < 0) break
                            val take = minOf(n, max - buf.size())
                            buf.write(chunk, 0, take)
                            if (buf.size() >= max) { cut = true; break }
                        }
                    }
                    push(
                        reqId,
                        JSONObject().put("status", resp.code).put("ctype", resp.header("Content-Type") ?: "")
                            .put("session", resp.header("Mcp-Session-Id") ?: "")
                            .put("body", String(buf.toByteArray(), Charsets.UTF_8)).put("cut", cut).toString()
                    )
                    done(reqId, null)
                }
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** Отправка сообщений провайдеру, ответ приходит в интерфейс кусками. */
    @JavascriptInterface
    fun chat(t: String, reqId: String, provider: String, messages: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        pool.execute {
            try {
                val p = JSONObject(provider)
                if (p.optInt("notify", 0) == 1) previews[reqId] = StringBuilder()
                // Статус «жду ответ» показываем в чате (notify) и в агенте (status), другим вызовам он не нужен.
                val status = p.optInt("notify", 0) == 1 || p.optInt("status", 0) == 1
                for (attempt in 1..FIRST_TRIES) {
                    // true: модель FIRST_BYTE_SEC секунд молчала и ничего не прислала, запрос отменён: повторяем.
                    // На последней попытке таймера нет: медленная модель всё равно ответит, остановить можно кнопкой «Стоп».
                    if (!chatOnce(reqId, p, messages, attempt, status, watch = attempt < FIRST_TRIES)) break
                    push(reqId, "\u0005Модель молчит $FIRST_BYTE_SEC с. Повтор ${attempt + 1}/$FIRST_TRIES…")
                }
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    private fun waitText(attempt: Int, sec: Long): String =
        if (attempt == 1) "Жду ответ модели: $sec с" else "Повтор $attempt/$FIRST_TRIES: жду ответ модели, $sec с"

    /** Один запрос к модели. Если FIRST_BYTE_SEC секунд не пришло ни одного куска, запрос отменяется и возвращается true. */
    private fun chatOnce(reqId: String, p: JSONObject, messages: String, attempt: Int, status: Boolean, watch: Boolean): Boolean {
        val got = AtomicBoolean(false)
        val silent = AtomicBoolean(false)
        val callRef = AtomicReference<Call?>(null)
        val t0 = System.currentTimeMillis()
        val ticker = if (status) watchdog.scheduleAtFixedRate(Runnable {
            if (!got.get()) push(reqId, "\u0005" + waitText(attempt, (System.currentTimeMillis() - t0) / 1000))
        }, 1, 1, TimeUnit.SECONDS) else null
        val killer = if (watch) watchdog.schedule(Runnable {
            if (!got.get()) {
                silent.set(true)
                callRef.get()?.cancel()
            }
        }, FIRST_BYTE_SEC, TimeUnit.SECONDS) else null
        try {
            val anthropic = p.getString("url").contains("anthropic.com")
                var first = open(reqId, p, JSONArray(messages), null, onCall = { callRef.set(it) })
                // Старые модели Claude не принимают большой max_tokens: повторяем с 4096.
                if (anthropic && first.code == 400 && first.peekBody(2000).string().contains("max_tokens")) {
                    first.close()
                    first = open(reqId, p, JSONArray(messages), 4096, onCall = { callRef.set(it) })
                }
                first.use { resp ->
                    if (!resp.isSuccessful) {
                        done(reqId, errorText(resp))
                        return@use
                    }
                    val src = resp.body!!.source()
                    // Расход токенов и цена, если провайдер их сообщает (уходит в JS куском с \u0002).
                    var uIn = -1L
                    var uOut = -1L
                    var uCost = -1.0
                    var cut = false // ответ оборван лимитом длины
                    val tc = ToolCalls() // вызовы инструментов (режим агента)
                    while (true) {
                        val line = src.readUtf8Line() ?: break
                        // Первый кусок пришёл: таймер ожидания и статус больше не нужны.
                        if (!got.getAndSet(true)) {
                            ticker?.cancel(false)
                            killer?.cancel(false)
                        }
                        if (!line.startsWith("data:")) continue
                        val data = line.substring(5).trim()
                        if (data == "[DONE]") break
                        val j = try { JSONObject(data) } catch (_: Exception) { continue }
                        if (anthropic) {
                            j.optJSONObject("message")?.optJSONObject("usage")?.let {
                                if (it.has("input_tokens")) uIn = it.optLong("input_tokens")
                            }
                            if (j.optString("type") == "message_delta") {
                                if (j.optJSONObject("delta")?.optString("stop_reason") == "max_tokens") cut = true
                                j.optJSONObject("usage")?.let { if (it.has("output_tokens")) uOut = it.optLong("output_tokens") }
                            }
                        } else {
                            j.optJSONObject("usage")?.let {
                                if (it.has("prompt_tokens")) uIn = it.optLong("prompt_tokens")
                                if (it.has("completion_tokens")) uOut = it.optLong("completion_tokens")
                                if (it.has("cost") && !it.isNull("cost")) uCost = it.optDouble("cost", -1.0)
                            }
                        }
                        val err = j.optJSONObject("error")
                        if (err != null) {
                            done(reqId, "ошибка: " + err.optString("message"))
                            return@use
                        }
                        var text: String? = null
                        var thought: String? = null
                        if (anthropic) {
                            if (j.optString("type") == "content_block_start") {
                                j.optJSONObject("content_block")?.let {
                                    if (it.optString("type") == "tool_use") tc.anthStart(j.optInt("index"), it.optString("id"), it.optString("name"))
                                }
                            }
                            if (j.optString("type") == "content_block_delta") {
                                j.optJSONObject("delta")?.let {
                                    if (it.optString("type") == "input_json_delta") tc.anthDelta(j.optInt("index"), it.optString("partial_json"))
                                }
                            }
                            val delta = if (j.optString("type") == "content_block_delta") j.optJSONObject("delta") else null
                            if (delta != null) {
                                if (delta.optString("type") == "thinking_delta") thought = delta.optString("thinking")
                                else text = delta.optString("text")
                            }
                        } else {
                            val ch0 = j.optJSONArray("choices")?.optJSONObject(0)
                            if (ch0?.optString("finish_reason") == "length") cut = true
                            val d = ch0?.optJSONObject("delta")
                            if (d != null) {
                                if (!d.isNull("content")) text = d.optString("content")
                                d.optJSONArray("tool_calls")?.let { arr ->
                                    for (n in 0 until arr.length()) {
                                        val c = arr.optJSONObject(n) ?: continue
                                        val f = c.optJSONObject("function")
                                        tc.oai(
                                            if (c.has("index")) c.optInt("index") else null,
                                            if (c.isNull("id")) null else c.optString("id"),
                                            if (f == null || f.isNull("name")) null else f.optString("name"),
                                            if (f == null || f.isNull("arguments")) null else f.optString("arguments")
                                        )
                                    }
                                }
                                val r = if (!d.isNull("reasoning_content")) d.optString("reasoning_content")
                                else if (!d.isNull("reasoning")) d.optString("reasoning") else null
                                if (!r.isNullOrEmpty()) thought = r
                            }
                        }
                        // Размышления модели идут отдельно: в начале куска символ \u0001.
                        if (!thought.isNullOrEmpty()) push(reqId, "\u0001" + thought)
                        if (!text.isNullOrEmpty()) push(reqId, text)
                    }
                    if (cut) push(reqId, "\u0003")
                    if (!tc.isEmpty()) push(reqId, "\u0004" + tc.json())
                    if (uIn >= 0 || uOut >= 0) {
                        val u = JSONObject().put("i", uIn).put("o", uOut)
                        if (uCost >= 0) u.put("c", uCost)
                        push(reqId, "\u0002" + u.toString())
                    }
                    done(reqId, null)
                }
                return false
            } catch (e: Exception) {
                if (silent.get() && !got.get()) return true
                done(reqId, netError(e))
                return false
            } finally {
                ticker?.cancel(false)
                killer?.cancel(false)
            }
    }

    /** Создание изображения. OpenRouter: chat/completions с modalities, остальные: /images/generations. Ответ: JSON {mime, b64}. */
    @JavascriptInterface
    fun image(t: String, reqId: String, provider: String, prompt: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        pool.execute {
            try {
                val p = JSONObject(provider)
                val key = SecureKeys.load(ctx, p.getString("id"))
                    ?: throw IllegalStateException("ключ не найден на устройстве")
                val base = normBase(p.getString("url"))
                if (base.contains("anthropic.com")) {
                    done(reqId, "Anthropic не создаёт изображения")
                    return@execute
                }
                val openRouter = base.contains("openrouter.ai")
                val body = JSONObject().put("model", p.getString("model"))
                val endpoint: String
                if (openRouter) {
                    endpoint = "$base/chat/completions"
                    body.put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", prompt)))
                    body.put("modalities", JSONArray().put("image").put("text"))
                } else {
                    endpoint = "$base/images/generations"
                    body.put("prompt", prompt).put("n", 1).put("size", "1024x1024")
                }
                val call = http.newCall(
                    Request.Builder().url(endpoint)
                        .header("Authorization", "Bearer $key")
                        .post(body.toString().toRequestBody("application/json".toMediaType()))
                        .build()
                )
                calls[reqId] = call
                call.execute().use { resp ->
                    if (!resp.isSuccessful) {
                        done(reqId, errorText(resp))
                        return@use
                    }
                    val j = JSONObject(resp.body!!.string())
                    var mime = "image/png"
                    var b64: String? = null
                    if (openRouter) {
                        val u = j.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")
                            ?.optJSONArray("images")?.optJSONObject(0)?.optJSONObject("image_url")?.optString("url")
                        if (u != null && u.startsWith("data:") && u.contains(",")) {
                            mime = u.substring(5, u.indexOf(';'))
                            b64 = u.substring(u.indexOf(',') + 1)
                        }
                    } else {
                        val d0 = j.optJSONArray("data")?.optJSONObject(0)
                        val inline = d0?.optString("b64_json").orEmpty()
                        if (inline.isNotEmpty()) {
                            b64 = inline
                        } else {
                            val u = d0?.optString("url").orEmpty()
                            if (u.startsWith("http")) {
                                http.newCall(Request.Builder().url(u).build()).execute().use { r ->
                                    if (r.isSuccessful) {
                                        mime = r.header("Content-Type") ?: "image/png"
                                        b64 = android.util.Base64.encodeToString(r.body!!.bytes(), android.util.Base64.NO_WRAP)
                                    }
                                }
                            }
                        }
                    }
                    if (b64.isNullOrEmpty()) {
                        done(reqId, "провайдер не вернул изображение: проверьте, что выбранная модель умеет рисовать")
                        return@use
                    }
                    push(reqId, JSONObject().put("mime", mime).put("b64", b64).toString())
                    done(reqId, null)
                }
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    @JavascriptInterface
    fun saveImage(name: String, mime: String, b64: String): Boolean = sx.saveBytes(name, mime, b64)

    @JavascriptInterface
    fun shareImage(name: String, mime: String, b64: String): Boolean = sx.fileBytes(name, mime, b64)

    /** Поиск в интернете: Tavily, Brave Search или Serper. Ответ приходит одним куском JSON. */
    @JavascriptInterface
    fun search(t: String, reqId: String, provider: String, query: String) {
        if (!Guard.ok(t)) {
            done(reqId, "отказано: запрос не из приложения")
            return
        }
        track(reqId)
        pool.execute {
            try {
                val p = JSONObject(provider)
                val key = SecureKeys.load(ctx, p.getString("id"))
                    ?: throw IllegalStateException("ключ не найден на устройстве")
                val url = p.getString("url").trim()
                val deep = p.optBoolean("deep", false)
                val q = WebRelevance.cleanQuery(query)
                val known = KNOWN_SEARCH.any { url.contains(it) }
                // Известные сервисы идут по своей схеме. Любой другой адрес: несколько вариантов запроса по очереди,
                // разбор ищет список результатов в самом ответе (GenericSearch).
                val reqs = if (known) listOf(buildSearchRequest(url, key, q, deep)) else genericSearchRequests(url, key, q, if (deep) 8 else 5)
                val client = if (known) http else fastHttp
                var first: String? = null // первая ошибка важнее: дальше пробуются другие формы запроса
                var ok = false
                for (rq in reqs) {
                    val call = client.newCall(rq)
                    calls[reqId] = call
                    ok = try {
                        call.execute().use { resp ->
                            if (!resp.isSuccessful) {
                                if (first == null) first = errorText(resp)
                                return@use false
                            }
                            val raw = resp.body!!.string()
                            if (known) {
                                push(reqId, WebRelevance.filter(parseSearch(url, raw), query))
                                return@use true
                            }
                            if (!GenericSearch.isJson(raw)) {
                                if (first == null) first = "сервис поиска ответил не JSON: проверьте адрес API"
                                return@use false
                            }
                            push(reqId, WebRelevance.filter(GenericSearch.results(raw).toString(), query))
                            true
                        }
                    } catch (e: IOException) {
                        if (first == null) first = netError(e)
                        false
                    }
                    if (ok) break
                }
                done(reqId, if (ok) null else (first ?: "поиск не ответил"))
            } catch (e: Exception) {
                done(reqId, netError(e))
            }
        }
    }

    /** Сервисы поиска со своей схемой запроса и разбора. Остальные адреса идут через общий путь (genericSearchRequests). */
    private val KNOWN_SEARCH = listOf("tavily.com", "exa.ai", "firecrawl.dev", "you.com", "ydc-index.io", "keirolabs", "brave.com", "serper.dev")

    /**
     * Неизвестный сервис поиска: три варианта по очереди. POST JSON с ключом в Authorization, POST JSON с X-API-Key,
     * GET с параметром q и ключом в Authorization. Ключ уходит только на адрес, который ввёл пользователь.
     */
    private fun genericSearchRequests(url: String, key: String, query: String, n: Int): List<Request> {
        val json = "application/json".toMediaType()
        val base = url.toHttpUrl()
        val body = JSONObject()
            .put("query", query).put("q", query)
            .put("max_results", n).put("num", n).put("count", n).put("limit", n)
            .toString().toRequestBody(json)
        val get = base.newBuilder()
            .addQueryParameter("q", query)
            .addQueryParameter("query", query)
            .addQueryParameter("count", n.toString())
            .build()
        return listOf(
            Request.Builder().url(base).header("Authorization", "Bearer $key").post(body).build(),
            Request.Builder().url(base).header("X-API-Key", key).post(body).build(),
            Request.Builder().url(get).header("Authorization", "Bearer $key").header("Accept", "application/json").build()
        )
    }

    // Ключ уходит только на настоящие адреса поддерживаемых провайдеров, а не на введённый URL.
    private fun buildSearchRequest(url: String, key: String, query: String, deep: Boolean = false): Request {
        val json = "application/json".toMediaType()
        val n = if (deep) 8 else 5
        return when {
            url.contains("tavily.com") -> Request.Builder()
                .url("https://api.tavily.com/search")
                .header("Authorization", "Bearer $key")
                .post(
                    JSONObject().put("query", query).put("max_results", n)
                        .put("search_depth", if (deep) "advanced" else "basic")
                        .toString().toRequestBody(json)
                )
                .build()
            url.contains("exa.ai") -> Request.Builder()
                .url("https://api.exa.ai/search")
                .header("x-api-key", key)
                .post(
                    JSONObject().put("query", query).put("numResults", n)
                        .put("contents", JSONObject().put("text", JSONObject().put("maxCharacters", 600)))
                        .toString().toRequestBody(json)
                )
                .build()
            url.contains("firecrawl.dev") -> Request.Builder()
                .url("https://api.firecrawl.dev/v2/search")
                .header("Authorization", "Bearer $key")
                .post(JSONObject().put("query", query).put("limit", n).toString().toRequestBody(json))
                .build()
            url.contains("you.com") || url.contains("ydc-index.io") -> Request.Builder()
                .url("https://ydc-index.io/v1/search")
                .header("X-API-Key", key)
                .post(JSONObject().put("query", query).put("count", n).toString().toRequestBody(json))
                .build()
            url.contains("keirolabs") -> Request.Builder()
                .url("https://api.keirolabs.cloud/api/v2/search/lite")
                .header("Authorization", "Bearer $key")
                .post(JSONObject().put("query", query).put("count", n).put("api_key", key).toString().toRequestBody(json))
                .build()
            url.contains("brave.com") -> Request.Builder()
                .url(
                    "https://api.search.brave.com/res/v1/web/search".toHttpUrl().newBuilder()
                        .addQueryParameter("q", query)
                        .addQueryParameter("count", n.toString())
                        .build()
                )
                .header("X-Subscription-Token", key)
                .header("Accept", "application/json")
                .build()
            url.contains("serper.dev") -> Request.Builder()
                .url("https://google.serper.dev/search")
                .header("X-API-KEY", key)
                .post(JSONObject().put("q", query).put("num", n).toString().toRequestBody(json))
                .build()
            else -> throw IllegalStateException("неизвестный сервис поиска")
        }
    }

    private fun parseSearch(url: String, raw: String): String {
        val out = JSONArray()
        val j = JSONObject(raw)
        fun add(title: String, link: String, snippet: String) {
            if (link.isNotEmpty()) {
                out.put(
                    JSONObject()
                        .put("title", title.ifEmpty { link })
                        .put("url", link)
                        .put("snippet", snippet.take(500))
                )
            }
        }
        val exa = url.contains("exa.ai")
        val fire = url.contains("firecrawl.dev")
        val you = url.contains("you.com") || url.contains("ydc-index.io")
        val items: JSONArray? = when {
            url.contains("tavily.com") || exa || url.contains("keirolabs") -> j.optJSONArray("results")
            url.contains("brave.com") -> j.optJSONObject("web")?.optJSONArray("results")
            fire -> j.optJSONArray("data") ?: j.optJSONObject("data")?.optJSONArray("web")
            you -> j.optJSONObject("results")?.optJSONArray("web")
            else -> j.optJSONArray("organic")
        }
        if (items != null) {
            for (i in 0 until items.length()) {
                val r = items.optJSONObject(i) ?: continue
                when {
                    url.contains("tavily.com") -> add(r.optString("title"), r.optString("url"), r.optString("content"))
                    url.contains("brave.com") -> add(r.optString("title"), r.optString("url"), r.optString("description"))
                    exa -> add(
                        r.optString("title"), r.optString("url"),
                        r.optString("text").ifEmpty { r.optJSONArray("highlights")?.optString(0).orEmpty() }
                            .ifEmpty { r.optString("summary") }
                    )
                    url.contains("keirolabs") -> add(r.optString("title"), r.optString("url"), r.optString("snippet"))
                    fire -> add(r.optString("title"), r.optString("url"), r.optString("description"))
                    you -> add(
                        r.optString("title"), r.optString("url"),
                        r.optString("description").ifEmpty { r.optJSONArray("snippets")?.optString(0).orEmpty() }
                    )
                    else -> add(r.optString("title"), r.optString("link"), r.optString("snippet"))
                }
            }
        }
        return out.toString()
    }

    // Адрес openrouter.ai без пути дополняем до настоящего адреса API.
    private fun normBase(url: String): String = Texts.normBase(url)

    private fun fetchModels(reqId: String, p: JSONObject): String {
        val key = SecureKeys.load(ctx, p.getString("id"))
            ?: throw IllegalStateException("ключ не найден на устройстве")
        val base = normBase(p.getString("url"))
        val anthropic = base.contains("anthropic.com")
        if (base.contains("openrouter.ai")) {
            // Список моделей у OpenRouter открыт без ключа, поэтому ключ проверяем отдельным запросом.
            val kc = fastHttp.newCall(
                Request.Builder().url("$base/key").header("Authorization", "Bearer $key").build()
            )
            calls[reqId] = kc
            kc.execute().use { r ->
                if (r.code == 401 || r.code == 403) throw IllegalStateException(errorText(r))
            }
        }
        val rb = Request.Builder()
        val endpoint: String
        if (anthropic) {
            val b = if (base.contains("/v1")) base else "$base/v1"
            endpoint = b.removeSuffix("/messages").trimEnd('/') + "/models?limit=1000"
            rb.header("x-api-key", key).header("anthropic-version", "2023-06-01")
        } else {
            endpoint = base.removeSuffix("/chat/completions").trimEnd('/') + "/models"
            rb.header("Authorization", "Bearer $key")
        }
        val call = fastHttp.newCall(rb.url(endpoint).build())
        calls[reqId] = call
        return call.execute().use { resp ->
            if (!resp.isSuccessful) throw IllegalStateException(errorText(resp))
            // Список моделей: {"data":[…]} (OpenAI и большинство), {"models":[…]} или сразу массив […] (например Together).
            val rawModels = resp.body!!.string().trim()
            val arr: JSONArray = (if (rawModels.startsWith("[")) JSONArray(rawModels)
            else JSONObject(rawModels).let { it.optJSONArray("data") ?: it.optJSONArray("models") })
                ?: throw IllegalStateException("провайдер не вернул список моделей")
            val out = JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id")
                if (id.isEmpty() || id == "null") continue
                val item = JSONObject().put("id", id)
                val name = o.optString("name")
                if (name.isNotEmpty() && name != "null" && name != id) item.put("name", name)
                val pr = o.optJSONObject("pricing")
                if (pr != null) {
                    // Бесплатная модель: цена запроса и ответа равна нулю (так у OpenRouter).
                    val free = id.endsWith(":free") ||
                        (pr.optString("prompt").toDoubleOrNull() == 0.0 && pr.optString("completion").toDoubleOrNull() == 0.0)
                    item.put("free", free)
                    // Тариф (доллары за 1 млн токенов), нужен для подсчёта цены ответа.
                    val pIn = pr.optString("prompt").toDoubleOrNull()
                    val pOut = pr.optString("completion").toDoubleOrNull()
                    if (pIn != null && pOut != null) {
                        item.put("pin", pIn * 1_000_000)
                        item.put("pout", pOut * 1_000_000)
                    }
                }
                // Размер контекстного окна, если провайдер его сообщает (OpenRouter: context_length).
                val cl = o.optLong("context_length", 0L)
                if (cl > 0L) item.put("cl", cl)
                // Возможности модели, если провайдер их сообщает (OpenRouter): картинки на выходе и размышление.
                val inMods = o.optJSONObject("architecture")?.optJSONArray("input_modalities")
                if (inMods != null) {
                    var vis = false
                    for (k in 0 until inMods.length()) if (inMods.optString(k) == "image") vis = true
                    item.put("vis", vis)
                }
                val outMods = o.optJSONObject("architecture")?.optJSONArray("output_modalities")
                if (outMods != null) {
                    var img = false
                    for (k in 0 until outMods.length()) if (outMods.optString(k) == "image") img = true
                    item.put("img", img)
                }
                val sp = o.optJSONArray("supported_parameters")
                if (sp != null) {
                    var th = false
                    for (k in 0 until sp.length()) {
                        val n = sp.optString(k)
                        if (n == "reasoning" || n == "include_reasoning") th = true
                    }
                    item.put("think", th)
                }
                out.put(item)
            }
            out.toString()
        }
    }

    /** fast = true: короткое ожидание (проверка ключа); иначе долгое, для ответов чата. */
    private fun open(reqId: String, p: JSONObject, msgs: JSONArray, maxTokens: Int?, fast: Boolean = false, onCall: ((Call) -> Unit)? = null): Response {
        val key = SecureKeys.load(ctx, p.getString("id"))
            ?: throw IllegalStateException("ключ не найден на устройстве")
        var base = normBase(p.getString("url"))
        val anthropic = base.contains("anthropic.com")
        // Системная инструкция: у Anthropic отдельное поле, у остальных первое сообщение с ролью system.
        val sys = p.optString("system")
        val all = JSONArray()
        if (!anthropic && sys.isNotEmpty()) all.put(JSONObject().put("role", "system").put("content", sys))
        for (i in 0 until msgs.length()) all.put(msgs.get(i))
        val body = JSONObject()
            .put("model", p.getString("model"))
            .put("messages", all)
            .put("stream", true)
        // Для OpenAI и OpenRouter просим в конце потока данные о расходе (токены, у OpenRouter и цена).
        if (!anthropic && (base.contains("openrouter.ai") || base.contains("api.openai.com"))) {
            body.put("stream_options", JSONObject().put("include_usage", true))
            if (base.contains("openrouter.ai")) body.put("usage", JSONObject().put("include", true))
        }
        // Apex Verify: лимит токенов для коротких запросов (аудит критиком). Без поля maxtok поведение прежнее.
        val extraMax = p.optInt("maxtok", 0).takeIf { it > 0 }
        val rb = Request.Builder()
        val endpoint: String
        if (anthropic) {
            if (!base.contains("/v1")) base += "/v1"
            endpoint = if (base.endsWith("/messages")) base else "$base/messages"
            body.put("max_tokens", maxTokens ?: extraMax ?: 16000)
            if (sys.isNotEmpty()) body.put("system", sys)
            rb.header("x-api-key", key).header("anthropic-version", "2023-06-01")
        } else {
            endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
            rb.header("Authorization", "Bearer $key")
        }
        // Режимы Thinking и Instant: think > 0 думать, think < 0 отвечать быстро, 0 как есть.
        val think = p.optInt("think", 0)
        // Apex Verify: rcap — ограничить размышления (проверка включена), rcrit — запрос критика. Без флагов поведение прежнее.
        val rcap = p.optBoolean("rcap", false)
        val rcrit = p.optBoolean("rcrit", false)
        if (anthropic && think > 0) {
            body.put("thinking", JSONObject().put("type", "enabled").put("budget_tokens", VerifyRules.thinkBudget(rcap)))
            body.put("max_tokens", 16000)
        } else if (!anthropic && base.contains("openrouter.ai")) {
            if (think > 0) body.put("reasoning", JSONObject().put("effort", "medium"))
            else if (think < 0) body.put("reasoning", JSONObject().put("enabled", false))
        }
        // Apex Verify: при проверке ограничиваем размышления там, где провайдер принимает параметр (правила в VerifyRules).
        // «Отвечать быстро» (think < 0) не трогаем. Anthropic ограничен бюджетом выше; у критика thinking выключен.
        if (rcap && think >= 0 && !anthropic) {
            VerifyRules.reasoningEffort(base, p.getString("model"), rcrit)?.let { effort ->
                if (base.contains("openrouter.ai")) body.put("reasoning", JSONObject().put("effort", effort))
                else body.put("reasoning_effort", effort)
            }
        }
        // Apex Verify: температуру шлём только там, где модель её принимает (правила в verify/VerifyRules.kt). top_p не шлём.
        if (p.has("temp") && VerifyRules.allowTemperature(p.getString("model"), anthropic && think > 0)) {
            body.put("temperature", VerifyRules.clampTemp(p.optDouble("temp", 1.0), anthropic))
        }
        if (!anthropic && extraMax != null) body.put(VerifyRules.tokenField(base, p.getString("model")), extraMax)
        // Встроенный поиск самого провайдера (кнопка «Поиск модели»): web = or | anthropic | oai, webmax = число источников.
        val webMode = p.optString("web")
        val webMax = p.optInt("webmax", 3).coerceIn(1, 10)
        if (webMode == "or" && base.contains("openrouter.ai")) {
            body.put("plugins", JSONArray().put(JSONObject().put("id", "web").put("max_results", webMax)))
        } else if (webMode == "anthropic" && anthropic) {
            body.put(
                "tools",
                JSONArray().put(JSONObject().put("type", "web_search_20250305").put("name", "web_search").put("max_uses", webMax))
            )
        } else if (webMode == "oai" && base.contains("api.openai.com")) {
            body.put("web_search_options", JSONObject())
        }
        // Режим агента: инструменты в формате провайдера присылает интерфейс (tools), модель сама решает, что вызвать.
        val agentTools = p.optJSONArray("tools")
        if (agentTools != null && agentTools.length() > 0) {
            body.put("tools", agentTools)
            if (!anthropic) body.put("tool_choice", "auto")
        }
        val client = if (fast) fastHttp else httpLong
        val call = client.newCall(
            rb.url(endpoint)
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        calls[reqId] = call
        onCall?.invoke(call)
        return call.execute()
    }

    private fun errorText(r: Response): String {
        val raw = try { r.body?.string().orEmpty() } catch (_: Exception) { "" }
        return Texts.httpError(r.code, raw)
    }

    private fun netError(e: Exception): String = Texts.netError(e)

    private fun js(code: String) {
        web.post { web.evaluateJavascript(code, null) }
    }

    private fun push(id: String, text: String) {
        val pv = previews[id]
        if (pv != null && pv.length < 240 && !text.startsWith("\u0001") && !text.startsWith("\u0002") && !text.startsWith("\u0004") && !text.startsWith("\u0005")) pv.append(text)
        js("KairemaNative.chunk(${JSONObject.quote(id)},${JSONObject.quote(text)})")
    }

    /** Долгие задачи держат службу переднего плана, пока не вызван done. */
    private val tracked = ConcurrentHashMap.newKeySet<String>()

    private fun track(id: String) {
        if (tracked.add(id)) KeepAliveService.begin(ctx)
    }

    private fun done(id: String, err: String?) {
        if (tracked.remove(id)) KeepAliveService.end(ctx)
        calls.remove(id)
        // Приложение свёрнуто или экран выключен: сообщаем, что ответ готов (если открыто, уведомление не показывается).
        val pv = previews.remove(id)
        if (pv != null) {
            if (err == null) Notifier.done(ctx, "Ответ готов", pv.toString().replace(Regex("\\s+"), " ").trim().take(180).ifEmpty { "Откройте Kairema, чтобы прочитать" })
            else if (err != "canceled") Notifier.done(ctx, "Не удалось получить ответ", err.take(180))
        }
        js("KairemaNative.done(${JSONObject.quote(id)},${if (err == null) "null" else JSONObject.quote(err)})")
    }
}
