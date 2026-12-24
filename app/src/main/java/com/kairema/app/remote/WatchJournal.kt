package com.kairema.app.remote

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Журнал запросов с часов: последние 50 вопросов и ответов. Хранится отдельно от чатов Kairema,
 * чтобы короткие вопросы с запястья не засоряли рабочие диалоги. Полный ответ можно дочитать на экране «Часы».
 */
object WatchJournal {
    private const val MAX = 50

    @Synchronized
    fun add(ctx: Context, provider: String, mode: String, q: String, answer: String, ms: Long, error: String) {
        val arr = load(ctx)
        arr.put(
            JSONObject()
                .put("t", System.currentTimeMillis())
                .put("p", provider)
                .put("m", mode)
                .put("q", q.take(500))
                .put("a", answer.take(4000))
                .put("ms", ms)
                .put("e", error)
        )
        val keep = JSONArray()
        for (i in maxOf(0, arr.length() - MAX) until arr.length()) keep.put(arr.get(i))
        prefs(ctx).edit().putString("journal", keep.toString()).apply()
    }

    @Synchronized
    fun all(ctx: Context): String = load(ctx).toString()

    private fun load(ctx: Context): JSONArray = try {
        JSONArray(prefs(ctx).getString("journal", "[]") ?: "[]")
    } catch (e: Exception) {
        JSONArray()
    }

    private fun prefs(ctx: Context): SharedPreferences = ctx.getSharedPreferences("watch", Context.MODE_PRIVATE)
}
