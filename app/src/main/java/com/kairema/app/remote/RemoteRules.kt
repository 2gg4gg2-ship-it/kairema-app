package com.kairema.app.remote

/**
 * Правила локального сервера для часов. Чистая логика без Android: проверяется в RemoteRulesTest.
 * Сервер слушает только 127.0.0.1, поэтому запросы из интернета не доходят. Защита от других приложений
 * на телефоне и от веб-страниц в браузере: токен, отказ при заголовке Origin, ограничение размера.
 */
object RemoteRules {
    const val PORT = 8766
    const val MAX_BODY = 64 * 1024
    const val MAX_HEAD = 8 * 1024

    /** Сравнение токена за постоянное время, чтобы не подбирать его по задержке ответа. */
    fun tokenOk(expected: String, given: String?): Boolean {
        if (given == null || expected.isEmpty() || given.length != expected.length) return false
        var diff = 0
        for (i in given.indices) diff = diff or (given[i].code xor expected[i].code)
        return diff == 0
    }

    /** Значение из заголовка «Authorization: Bearer <токен>». */
    fun bearer(authHeader: String?): String? {
        if (authHeader == null) return null
        val prefix = "Bearer "
        return if (authHeader.startsWith(prefix)) authHeader.substring(prefix.length).trim() else null
    }

    /** Любой Origin означает запрос из браузера или веб-страницы. Часы и curl его не присылают. */
    fun originBlocked(origin: String?): Boolean = origin != null && origin.isNotEmpty()

    fun jobIdOk(id: String): Boolean = Regex("^[a-f0-9]{16}$").matches(id)
}
