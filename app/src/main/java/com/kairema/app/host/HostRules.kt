package com.kairema.app.host

/**
 * Правила жизни окна WebView (чистая логика, без Android: проверяется локально тестом HostRulesTest).
 */
object HostRules {
    /**
     * Окно держим, пока на экране есть приложение или идёт задача (служба переднего плана).
     * Иначе окно уничтожаем, чтобы не держать память впустую.
     */
    fun keepWebView(screenAttached: Boolean, taskRunning: Boolean): Boolean = screenAttached || taskRunning
}
