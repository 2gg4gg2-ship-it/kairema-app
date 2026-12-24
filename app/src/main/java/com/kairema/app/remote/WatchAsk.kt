package com.kairema.app.remote

import android.content.Context
import com.kairema.app.data.SecureKeys
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Один запрос к провайдеру без потока (для часов). Поддержаны провайдеры в формате chat/completions.
 * Встроенный поиск: OpenRouter (плагин web) и модели OpenAI с search. Anthropic в этом срезе не поддержан.
 */
object WatchAsk {
    private val client = OkHttpClient.Builder()
        .callTimeout(90, TimeUnit.SECONDS)
        .build()

    // Те же диапазоны, что у кнопки «Убирать иероглифы» в интерфейсе (quality.js).
    private val cjkRe = Regex(
        "[\\u2E80-\\u303F\\u3040-\\u30FF\\u3100-\\u312F\\u31C0-\\u31EF\\u31F0-\\u31FF\\u3400-\\u4DBF\\u4E00-\\u9FFF" +
            "\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFE30-\\uFE4F\\uFF00-\\uFF60]"
    )

    fun ask(ctx: Context, prov: JSONObject, question: String, mode: String, search: Boolean, cjk: Boolean, role: String = ""): String {
        val id = prov.getString("id")
        val key = SecureKeys.load(ctx, id) ?: throw IllegalStateException("ключ не найден на устройстве")
        val base = prov.getString("url").trimEnd('/')
        if (base.contains("anthropic.com")) throw IllegalStateException("Anthropic в часовом режиме пока не поддержан")
        val endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"

        val sys = StringBuilder(roleInstruction(role) ?: instruction(mode))
        val memory = WatchProfile.memory(ctx)
        if (memory.isNotEmpty()) sys.append("\n\nПамять о пользователе:\n").append(memory)

        val msgs = JSONArray()
            .put(JSONObject().put("role", "system").put("content", sys.toString()))
            .put(JSONObject().put("role", "user").put("content", question))
        val body = JSONObject()
            .put("model", prov.getString("model"))
            .put("messages", msgs)
            .put("stream", false)
            .put("max_tokens", maxTokens(mode))
        if (search) applySearch(body, prov.optString("web"))

        val req = Request.Builder()
            .url(endpoint)
            .header("Authorization", "Bearer $key")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
        client.newCall(req).execute().use { r ->
            val text = r.body?.string().orEmpty()
            // Тело ошибки провайдера не показываем: там может оказаться фрагмент запроса.
            if (!r.isSuccessful) throw IllegalStateException("провайдер ответил HTTP ${r.code}")
            val reply = JSONObject(text).getJSONArray("choices").getJSONObject(0)
                .getJSONObject("message").getString("content")
            return clean(reply, cjk)
        }
    }

    /** Поиск провайдера: тот же вид параметров, что в Bridge.open (web = or | oai). */
    fun applySearch(body: JSONObject, kind: String) {
        when (kind) {
            "or" -> body.put("plugins", JSONArray().put(JSONObject().put("id", "web").put("max_results", 3)))
            "oai" -> body.put("web_search_options", JSONObject())
            else -> throw IllegalStateException("у провайдера нет встроенного поиска")
        }
    }

    /** Роли и шаблоны из интерфейса часов. Неизвестная роль игнорируется, берётся режим. */
    fun roleInstruction(role: String): String? = when (role) {
        "study" -> "Объясняй по шагам, как репетитор, с короткими примерами. Ответ по-русски."
        "simple" -> "Объясняй максимально просто, как ребёнку. Ответ по-русски."
        "translate" -> "Переводи текст: на русский, если он на другом языке; иначе на английский. Только перевод."
        "brief" -> "Отвечай одной короткой фразой по-русски."
        else -> null
    }

    fun instruction(mode: String): String = when (mode) {
        "long" -> "Ответь по-русски, подробно и структурированно, простым текстом."
        "code" -> "Дай рабочий код с короткими пояснениями. Без лишней воды."
        else -> "Ответь по-русски очень коротко: 1–3 предложения, без markdown и списков."
    }

    fun maxTokens(mode: String): Int = when (mode) {
        "long" -> 1500
        "code" -> 2000
        else -> 300
    }

    /** Блоки рассуждений не отдаём часам; при включённой опции убираем иероглифы. */
    fun clean(raw: String, cjk: Boolean): String {
        var s = raw
            .replace(Regex("<think>[\\s\\S]*?</think>"), "")
            .replace(Regex("<think>[\\s\\S]*$"), "")
            .trim()
        if (cjk) s = s.replace(cjkRe, "")
        return s
    }
}
