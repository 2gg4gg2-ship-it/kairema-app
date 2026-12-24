package com.kairema.app.sound

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SoundRulesTest {
    @Test fun levelZeroIsSilent() = assertEquals(0f, SoundRules.volume(0), 0f)
    @Test fun unknownLevelIsSilent() = assertEquals(0f, SoundRules.volume(9), 0f)
    @Test fun quietIsQuieterThanNormal() {
        assertTrue(SoundRules.volume(1) > 0f)
        assertTrue(SoundRules.volume(1) < SoundRules.volume(2))
    }
    @Test fun onlyKnownEventsPlay() {
        assertTrue(SoundRules.known("send"))
        assertTrue(SoundRules.known("done"))
        assertTrue(SoundRules.known("error"))
        assertFalse(SoundRules.known("tick"))
        assertFalse(SoundRules.known("../x"))
        assertFalse(SoundRules.known(""))
    }
}
