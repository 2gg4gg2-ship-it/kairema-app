package com.kairema.app.host

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Окно WebView держим, пока есть экран или задача; без обоих его уничтожаем (версия 0.64.0). */
class HostRulesTest {
    @Test
    fun keptWhenScreenIsOpen() {
        assertTrue(HostRules.keepWebView(screenAttached = true, taskRunning = false))
    }

    @Test
    fun keptWhenTaskRunsWithoutScreen() {
        // главный сценарий: экран закрыт, агент работает в службе
        assertTrue(HostRules.keepWebView(screenAttached = false, taskRunning = true))
    }

    @Test
    fun releasedWhenNothingIsLeft() {
        assertFalse(HostRules.keepWebView(screenAttached = false, taskRunning = false))
    }

    @Test
    fun keptWhenBothHold() {
        assertTrue(HostRules.keepWebView(screenAttached = true, taskRunning = true))
    }
}
