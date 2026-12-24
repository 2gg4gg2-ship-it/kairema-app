package com.kairema.app.remote

import android.content.Context
import org.json.JSONObject

/**
 * Профиль часов: присылает интерфейс Kairema через мост. Формат:
 * {"providers":[{"id","name","url","model"}],"memory":"текст","web":false}
 * Ключи сюда не попадают: они лежат в SecureKeys, а профиль берёт только id, url и model.
 */
object WatchProfile {
    private const val PREFS = "watch"
    private const val KEY = "profile"
    private const val MAX = 64 * 1024

    fun save(ctx: Context, json: String) {
        if (json.length > MAX) return
        JSONObject(json) // проверка, что это JSON; ошибку бросит вызывающий код
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
    }

    fun load(ctx: Context): JSONObject? {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
        return try {
            JSONObject(raw)
        } catch (e: Exception) {
            null
        }
    }

    /** Провайдер из профиля по id. Чужой адрес подставить нельзя: берём только то, что прислал интерфейс. */
    fun provider(ctx: Context, id: String): JSONObject? {
        val arr = load(ctx)?.optJSONArray("providers") ?: return null
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            if (p.optString("id") == id) return p
        }
        return null
    }

    fun memory(ctx: Context): String = load(ctx)?.optString("memory").orEmpty()
}
