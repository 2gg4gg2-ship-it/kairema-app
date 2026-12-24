package com.kairema.app.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteRulesTest {
    private val token = "0123456789abcdef"

    @Test fun tokenMustMatchExactly() {
        assertTrue(RemoteRules.tokenOk(token, token))
        assertFalse(RemoteRules.tokenOk(token, null))
        assertFalse(RemoteRules.tokenOk(token, "0123456789abcdeX"))
        assertFalse(RemoteRules.tokenOk(token, "0123"))
        assertFalse(RemoteRules.tokenOk("", ""))
    }

    @Test fun bearerParsing() {
        assertEquals(token, RemoteRules.bearer("Bearer $token"))
        assertEquals(token, RemoteRules.bearer("Bearer   $token  "))
        assertNull(RemoteRules.bearer("Basic $token"))
        assertNull(RemoteRules.bearer(null))
    }

    @Test fun anyOriginIsBlocked() {
        assertTrue(RemoteRules.originBlocked("https://evil.example"))
        assertTrue(RemoteRules.originBlocked("null"))
        assertFalse(RemoteRules.originBlocked(null))
        assertFalse(RemoteRules.originBlocked(""))
    }

    @Test fun jobIdFormat() {
        assertTrue(RemoteRules.jobIdOk("0123456789abcdef"))
        assertFalse(RemoteRules.jobIdOk("../etc/passwd"))
        assertFalse(RemoteRules.jobIdOk("0123456789ABCDEF"))
        assertFalse(RemoteRules.jobIdOk("short"))
    }
}
