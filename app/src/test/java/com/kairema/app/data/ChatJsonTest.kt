package com.kairema.app.data

import org.junit.Assert.assertEquals
import org.junit.Test

class ChatJsonTest {

    @Test
    fun quoteEscapesSpecials() {
        assertEquals("\"a\\\"b\\\\c\\nd\\te\\u0001\"", ChatJson.quote("a\"b\\c\nd\te\u0001"))
    }

    @Test
    fun emptyListIsEmptyArray() {
        assertEquals("[]", ChatJson.list(emptyList()))
    }

    @Test
    fun messagesAreInsertedAsIs() {
        val row = ChatJson.Row("c\"1", "Название", 1, 0, 42L, "[{\"r\":\"u\",\"t\":\"привет\"}]")
        assertEquals(
            "[{\"id\":\"c\\\"1\",\"title\":\"Название\",\"named\":1,\"pinned\":0,\"ts\":42," +
                "\"msgs\":[{\"r\":\"u\",\"t\":\"привет\"}]}]",
            ChatJson.list(listOf(row))
        )
    }

    @Test
    fun brokenOrMissingMessagesBecomeEmptyArray() {
        assertEquals("[]", ChatJson.msgsOrEmpty(null))
        assertEquals("[]", ChatJson.msgsOrEmpty("  "))
        assertEquals("[]", ChatJson.msgsOrEmpty("{oops"))
        assertEquals("[1]", ChatJson.msgsOrEmpty(" [1] "))
    }

    @Test
    fun orderIsKept() {
        val a = ChatJson.Row("a", "A", 0, 0, 2L, "[]")
        val b = ChatJson.Row("b", "B", 0, 1, 1L, "[]")
        assertEquals(
            "[{\"id\":\"a\",\"title\":\"A\",\"named\":0,\"pinned\":0,\"ts\":2,\"msgs\":[]}," +
                "{\"id\":\"b\",\"title\":\"B\",\"named\":0,\"pinned\":1,\"ts\":1,\"msgs\":[]}]",
            ChatJson.list(listOf(a, b))
        )
    }
}
