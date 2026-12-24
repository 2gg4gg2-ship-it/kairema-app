package com.kairema.app.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchAskTest {
    @Test fun removesClosedAndUnclosedThinkBlocks() {
        assertEquals("Ответ", WatchAsk.clean("<think>размышляю</think>Ответ", false))
        assertEquals("Ответ", WatchAsk.clean("Ответ<think>обрыв без закрытия", false))
    }

    @Test fun removesCjkOnlyWhenEnabled() {
        assertEquals("Привет 你好", WatchAsk.clean("Привет 你好", false))
        assertEquals("Привет ", WatchAsk.clean("Привет 你好", true))
    }

    @Test fun shortModeIsShortest() {
        assertTrue(WatchAsk.maxTokens("short") < WatchAsk.maxTokens("long"))
        assertTrue(WatchAsk.instruction("short").contains("коротко"))
    }

    @Test fun cjkRangeDoesNotTouchCyrillicOrLatin() {
        assertFalse(WatchAsk.clean("Ёжик ґ Ї abc", true).isEmpty())
        assertEquals("Ёжик ґ Ї abc", WatchAsk.clean("Ёжик ґ Ї abc", true))
    }
}
