package com.kairema.app.remote

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Локальный HTTP на 127.0.0.1:8766 для часов. Маршруты:
 *   GET  /health            без токена, только {"ok":true}
 *   POST /ask               {"provider","mode","q","search"} -> 202 {"jobId"}
 *   GET  /job/{id}          -> {"state","text","error"}
 * Всё остальное требует Authorization: Bearer <токен>. Токен создаётся при первом запуске и пишется в logcat
 * (тег KairemaWatch). Состояние сервера виден через status() и экран «Часы».
 *
 * Правило запуска: всё, что может упасть, выполняется до bind(). Любая ошибка после bind() закрывает сокет,
 * иначе ядро принимает соединения в очередь, а читать их некому (клиент получает таймаут без ответа).
 */
object RemoteServer {
    private const val TAG = "KairemaWatch"
    private const val PREFS = "watch"

    @Volatile private var server: ServerSocket? = null

    /** "listening", "stopped" или "error: причина". */
    @Volatile private var state: String = "stopped"

    private val pool: ExecutorService = Executors.newCachedThreadPool()
    val jobs = WatchJobs()

    fun status(): String = state

    @Synchronized
    fun start(ctx: Context) {
        if (state == "listening" && server != null) return
        var sock: ServerSocket? = null
        try {
            val token = token(ctx) // может бросить исключение: делаем ДО bind
            val ss = ServerSocket()
            sock = ss
            ss.reuseAddress = true
            ss.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), RemoteRules.PORT), 16)
            server = ss
            state = "listening"
            Thread({ acceptLoop(ss, ctx, token) }, "watch-accept").apply { isDaemon = true; start() }
            Log.i(TAG, "сервер на 127.0.0.1:${RemoteRules.PORT}, токен: $token")
        } catch (e: Exception) {
            try {
                sock?.close()
            } catch (_: Exception) {
            }
            server = null
            state = "error: ${e.message}"
            Log.w(TAG, "сервер не запущен: ${e.message}")
        }
    }

    private fun acceptLoop(ss: ServerSocket, ctx: Context, token: String) {
        while (!ss.isClosed) {
            val s: Socket = try {
                ss.accept()
            } catch (e: Exception) {
                if (ss.isClosed) break
                // Одна неудачная попытка не должна останавливать приём: логируем и продолжаем.
                Log.w(TAG, "accept: ${e.message}")
                try {
                    Thread.sleep(200)
                } catch (_: InterruptedException) {
                }
                continue
            }
            Log.i(TAG, "соединение от ${s.inetAddress.hostAddress}")
            pool.execute { handle(ctx, s, token) }
        }
        if (state == "listening") state = "error: приём соединений остановлен"
    }

    /** Токен для экрана «Часы» (создаётся при первом запуске). */
    fun token(ctx: Context): String {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getString("token", null)?.let { return it }
        val bytes = ByteArray(24)
        java.security.SecureRandom().nextBytes(bytes)
        val t = bytes.joinToString("") { "%02x".format(it) }
        prefs.edit().putString("token", t).apply()
        return t
    }

    private fun handle(ctx: Context, s: Socket, token: String) {
        try {
            s.soTimeout = 5000
            if (!s.inetAddress.isLoopbackAddress) return
            val inp = BufferedInputStream(s.getInputStream())
            val out = s.getOutputStream()
            val (code, json) = try {
                route(ctx, inp, token)
            } catch (e: SocketTimeoutException) {
                408 to err("timeout")
            } catch (e: Exception) {
                400 to err("bad_request")
            }
            write(out, code, json)
        } catch (e: Exception) {
            Log.w(TAG, "запрос: ${e.message}")
        } finally {
            try {
                s.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun route(ctx: Context, inp: InputStream, token: String): Pair<Int, String> {
        val head = readHead(inp) ?: return 400 to err("bad_request")
        val lines = head.split("\r\n")
        val req = lines[0].split(" ")
        if (req.size < 2) return 400 to err("bad_request")
        val method = req[0]
        val path = req[1].substringBefore('?')
        val h = HashMap<String, String>()
        for (l in lines.drop(1)) {
            val i = l.indexOf(':')
            if (i > 0) h[l.substring(0, i).trim().lowercase()] = l.substring(i + 1).trim()
        }
        if (RemoteRules.originBlocked(h["origin"])) return 403 to err("origin_forbidden")
        val len = h["content-length"]?.toIntOrNull() ?: 0
        if (len < 0 || len > RemoteRules.MAX_BODY) return 413 to err("too_large")
        if (method == "GET" && path == "/health") return 200 to JSONObject().put("ok", true).put("v", 1).toString()
        if (!RemoteRules.tokenOk(token, RemoteRules.bearer(h["authorization"]))) return 401 to err("unauthorized")
        if (method == "GET" && path == "/profile") {
            // Для экрана часов: подключённые провайдеры без ключей, адресов и памяти, плюс активный.
            val p = WatchProfile.load(ctx) ?: return 503 to err("profile_missing")
            val src = p.optJSONArray("providers") ?: org.json.JSONArray()
            val out = org.json.JSONArray()
            for (i in 0 until src.length()) {
                val x = src.optJSONObject(i) ?: continue
                out.put(JSONObject().put("id", x.optString("id")).put("name", x.optString("name")).put("web", x.optString("web")))
            }
            return 200 to JSONObject()
                .put("providers", out)
                .put("active", p.optString("active"))
                .toString()
        }
        if (method == "POST" && path == "/ask") return ask(ctx, readBody(inp, len))
        if (method == "GET" && path.startsWith("/job/")) {
            val id = path.removePrefix("/job/")
            if (!RemoteRules.jobIdOk(id)) return 400 to err("bad_id")
            val j = jobs.get(id) ?: return 404 to err("not_found")
            return 200 to JSONObject()
                .put("state", j.state.name.lowercase())
                .put("text", j.text)
                .put("error", j.error)
                .toString()
        }
        return 404 to err("not_found")
    }

    private fun ask(ctx: Context, body: String): Pair<Int, String> {
        val req = JSONObject(body)
        val q = req.optString("q").trim()
        val mode = req.optString("mode", "short")
        val role = req.optString("role")
        val search = req.optBoolean("search", false)
        if (q.isEmpty() || q.length > 4000) return 400 to err("bad_question")
        if (mode !in setOf("short", "long", "code")) return 400 to err("bad_mode")
        val profile = WatchProfile.load(ctx) ?: return 503 to err("profile_missing")
        // Пустой provider — активный провайдер Kairema из профиля (поле active).
        val pid = req.optString("provider").ifEmpty { profile.optString("active") }
        val prov = WatchProfile.provider(ctx, pid) ?: return 404 to err("unknown_provider")
        if (search && prov.optString("web").isEmpty()) return 400 to err("search_unsupported")
        val cjk = profile.optBoolean("cjk", true)
        val id = jobs.create()
        val started = System.currentTimeMillis()
        pool.execute {
            try {
                val answer = WatchAsk.ask(ctx, prov, q, mode, search, cjk, role)
                jobs.finish(id, answer)
                WatchJournal.add(ctx, pid, mode, q, answer, System.currentTimeMillis() - started, "")
            } catch (e: Exception) {
                val msg = e.message ?: "ошибка"
                jobs.fail(id, msg)
                WatchJournal.add(ctx, pid, mode, q, "", System.currentTimeMillis() - started, msg)
            }
        }
        return 202 to JSONObject().put("jobId", id).toString()
    }

    private fun readHead(inp: InputStream): String? {
        val buf = ByteArrayOutputStream()
        var last4 = 0
        while (buf.size() < RemoteRules.MAX_HEAD) {
            val b = inp.read()
            if (b < 0) return null
            buf.write(b)
            last4 = (last4 shl 8) or b
            if (last4 == 0x0D0A0D0A) return buf.toString(Charsets.ISO_8859_1.name()).dropLast(4)
        }
        return null
    }

    private fun readBody(inp: InputStream, len: Int): String {
        val b = ByteArray(len)
        var got = 0
        while (got < len) {
            val n = inp.read(b, got, len - got)
            if (n < 0) break
            got += n
        }
        return String(b, 0, got, Charsets.UTF_8)
    }

    private fun err(code: String): String = JSONObject().put("error", code).toString()

    private fun write(out: OutputStream, code: Int, json: String) {
        val reason = when (code) {
            200 -> "OK"
            202 -> "Accepted"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            408 -> "Request Timeout"
            413 -> "Payload Too Large"
            503 -> "Service Unavailable"
            else -> "Error"
        }
        val bytes = json.toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 $code $reason\r\n" +
            "Content-Type: application/json; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n"
        out.write(head.toByteArray(Charsets.ISO_8859_1))
        out.write(bytes)
        out.flush()
    }
}
