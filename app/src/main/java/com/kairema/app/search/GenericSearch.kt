package com.kairema.app.search

import org.json.JSONArray
import org.json.JSONObject

/**
 * Разбор ответа любого поискового API. Известные сервисы (Tavily, Brave и другие) разбираются по своей схеме,
 * а для остальных список результатов ищется в самом JSON: массив объектов, у которых есть ссылка (http…).
 * Ключи названий полей подобраны по частым схемам (url/link/href, title/name, snippet/content/description и т. д.).
 */
object GenericSearch {
    private val URL_KEYS = listOf("url", "link", "href", "source_url", "sourceUrl")
    private val TITLE_KEYS = listOf("title", "name", "headline")
    private val TEXT_KEYS = listOf("snippet", "description", "content", "text", "summary", "excerpt", "body")
    private val ARRAY_TEXT_KEYS = listOf("snippets", "highlights", "extras")
    /** Ключи, в которых API обычно кладёт список результатов. Проверяются первыми. */
    private val LIST_KEYS = listOf("results", "organic", "organic_results", "web", "items", "data", "hits", "documents", "sources")
    private const val MAX_DEPTH = 4

    /** Результаты в виде JSON-массива {title, url, snippet}. Пустой массив, если список не найден. */
    fun results(raw: String): JSONArray {
        val out = JSONArray()
        val list = findList(parse(raw), 0) ?: return out
        for (i in 0 until list.length()) {
            val r = list.optJSONObject(i) ?: continue
            val link = firstString(r, URL_KEYS)
            if (link.isEmpty()) continue
            val title = firstString(r, TITLE_KEYS).ifEmpty { link }
            val snippet = firstString(r, TEXT_KEYS).ifEmpty { firstArrayItem(r) }
            out.put(JSONObject().put("title", title).put("url", link).put("snippet", snippet.take(500)))
        }
        return out
    }

    fun isJson(raw: String): Boolean = parse(raw) != null

    /** Ответ — не JSON (например, HTML страницы ошибки): возвращаем null. */
    private fun parse(raw: String): Any? {
        val t = raw.trim()
        return try {
            if (t.startsWith("[")) JSONArray(t) else JSONObject(t)
        } catch (_: Exception) {
            null
        }
    }

    /** Ищет массив со ссылками: сначала по известным ключам, потом обходом вложенных объектов. */
    private fun findList(node: Any?, depth: Int): JSONArray? {
        if (node == null || depth > MAX_DEPTH) return null
        if (node is JSONArray) {
            if (hasLink(node)) return node
            for (i in 0 until node.length()) {
                findList(node.opt(i), depth + 1)?.let { return it }
            }
            return null
        }
        if (node is JSONObject) {
            for (k in LIST_KEYS) {
                if (node.has(k)) findList(node.opt(k), depth + 1)?.let { return it }
            }
            val keys = node.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                findList(node.opt(k), depth + 1)?.let { return it }
            }
        }
        return null
    }

    private fun hasLink(a: JSONArray): Boolean {
        for (i in 0 until minOf(a.length(), 3)) {
            val r = a.optJSONObject(i) ?: continue
            if (firstString(r, URL_KEYS).isNotEmpty()) return true
        }
        return false
    }

    /** Первое непустое строковое значение по списку ключей; ссылкой считается только адрес, начинающийся с http. */
    private fun firstString(o: JSONObject, keys: List<String>): String {
        for (k in keys) {
            if (!o.has(k) || o.isNull(k)) continue
            val v = o.optString(k, "").trim()
            if (v.isEmpty()) continue
            if (keys === URL_KEYS && !v.startsWith("http")) continue
            return v
        }
        return ""
    }

    private fun firstArrayItem(o: JSONObject): String {
        for (k in ARRAY_TEXT_KEYS) {
            val a = o.optJSONArray(k) ?: continue
            val v = a.optString(0, "").trim()
            if (v.isNotEmpty()) return v
        }
        return ""
    }
}
