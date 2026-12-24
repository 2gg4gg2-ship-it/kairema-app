package com.kairema.app.sound

/**
 * Правила звуков событий. Без Android, поэтому проверяется локально (docs/tests/kotlin_local.sh).
 * Уровни совпадают с настройкой «Звуки» в интерфейсе: 0 = выкл, 1 = тихие, 2 = обычные.
 */
object SoundRules {
    /** События, для которых есть файлы в res/raw: отправка, ответ готов, ошибка. */
    val EVENTS: Set<String> = setOf("send", "done", "error")

    /** Громкость для уровня. Звук идёт через SoundPool с системной громкостью, сюда не влияет. */
    fun volume(level: Int): Float = when (level) {
        1 -> 0.35f
        2 -> 0.8f
        else -> 0f
    }

    fun known(name: String): Boolean = name in EVENTS
}
