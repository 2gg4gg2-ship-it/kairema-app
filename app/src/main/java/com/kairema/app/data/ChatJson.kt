package com.kairema.app.data

/**
 * Список чатов для интерфейса одной строкой JSON. Сообщения уже лежат в базе как JSON-текст,
 * поэтому вставляются как есть: без разбора и повторной сборки на стороне Kotlin.
 * Для большой истории это заметно меньше работы и памяти (меньше пауз сборщика мусора при запуске).
 * Чистый Kotlin без Android: проверяется локально (docs/tests/kotlin_local.sh).
 */
object ChatJson {

    class Row(val id: String, val title: String, val named: Int, val pinned: Int, val ts: Long, val msgs: String?)

    /** Строка в JSON-кавычках с экранированием. */
    fun quote(s: String): String {
        val sb = StringBuilder(s.length + 2).append('"')
        for (ch in s) {
            when {
                ch == '"' -> sb.append("\\\"")
                ch == '\\' -> sb.append("\\\\")
                ch == '\n' -> sb.append("\\n")
                ch == '\r' -> sb.append("\\r")
                ch == '\t' -> sb.append("\\t")
                ch < ' ' -> sb.append(String.format("\\u%04x", ch.code))
                else -> sb.append(ch)
            }
        }
        return sb.append('"').toString()
    }

    /** Сообщения должны быть JSON-массивом; иначе пустой список (как раньше). */
    fun msgsOrEmpty(raw: String?): String {
        val t = raw?.trim().orEmpty()
        return if (t.startsWith("[") && t.endsWith("]")) t else "[]"
    }

    /** Массив чатов в том порядке, в каком пришли строки. */
    fun list(rows: List<Row>): String {
        val sb = StringBuilder("[")
        rows.forEachIndexed { i, r ->
            if (i > 0) sb.append(',')
            sb.append("{\"id\":").append(quote(r.id))
                .append(",\"title\":").append(quote(r.title))
                .append(",\"named\":").append(r.named)
                .append(",\"pinned\":").append(r.pinned)
                .append(",\"ts\":").append(r.ts)
                .append(",\"msgs\":").append(msgsOrEmpty(r.msgs))
                .append('}')
        }
        return sb.append(']').toString()
    }
}
