package com.kairema.app.verify

/**
 * Apex Verify: правила запроса к провайдеру. Чистая логика без Android, проверяется JUnit (docs/tests/kotlin_local.sh).
 *
 * temperature шлём не всегда:
 *  - Anthropic с thinking принимает только свою фиксированную температуру;
 *  - OpenAI o-серии и gpt-5, DeepSeek reasoner и R1 не принимают её или не используют.
 * top_p не шлём вообще: новые модели Anthropic отклоняют пару temperature + top_p.
 */
object VerifyRules {

    /** Имя модели без префикса провайдера: «openai/o3-mini» → «o3-mini». */
    fun shortName(model: String): String = model.trim().lowercase().substringAfterLast('/')

    /** OpenAI-рассуждающие модели: o1, o3, o4-mini и так далее, а также gpt-5. */
    fun isOpenAiReasoning(model: String): Boolean {
        val n = shortName(model)
        return Regex("^o\\d").containsMatchIn(n) || n.startsWith("gpt-5")
    }

    /** DeepSeek reasoner и R1. */
    fun isDeepSeekReasoner(model: String): Boolean {
        val n = shortName(model)
        return n.contains("reasoner") || Regex("(^|[-_])r1($|[-_])").containsMatchIn(n)
    }

    /** true: модели можно отправить поле temperature. thinking: включено ли внутреннее рассуждение Anthropic. */
    fun allowTemperature(model: String, thinking: Boolean): Boolean {
        if (thinking) return false
        return !(isOpenAiReasoning(model) || isDeepSeekReasoner(model))
    }

    /** Температура в допустимом диапазоне: у Anthropic 0..1, у остальных 0..2. Пустое значение становится 1. */
    fun clampTemp(t: Double, anthropic: Boolean): Double {
        if (t.isNaN()) return 1.0
        val top = if (anthropic) 1.0 else 2.0
        return t.coerceIn(0.0, top)
    }

    /** Поле лимита токенов: у OpenAI-рассуждающих моделей max_completion_tokens, у остальных max_tokens. */
    fun tokenField(base: String, model: String): String =
        if (base.contains("api.openai.com") && isOpenAiReasoning(model)) "max_completion_tokens" else "max_tokens"
}
