package com.kairema.app.shot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class ShotRulesTest {
    private fun tree(): Triple<File, File, File> {
        val base = File(System.getProperty("java.io.tmpdir"), "shot-test-" + System.nanoTime()).apply { mkdirs() }
        val root = File(base, "work").apply { mkdirs() }
        File(root, "kairema-work/game").apply { mkdirs() }
        File(root, "kairema-work/game/index.html").writeText("<h1>hi</h1>")
        File(root, "kairema-work/game/a.txt").writeText("x")
        val outside = File(base, "outside").apply { mkdirs() }
        File(outside, "secret.html").writeText("secret")
        return Triple(base, root, outside)
    }

    @Test fun sizesAreClamped() {
        assertEquals(160, ShotRules.clampW(10))
        assertEquals(1080, ShotRules.clampW(5000))
        assertEquals(640, ShotRules.clampH(640))
        assertEquals(4000, ShotRules.clampWait(99999))
        assertEquals(0, ShotRules.clampWait(-5))
    }

    @Test fun safeFileAcceptsHtmlInsideProject() {
        val (base, root, _) = tree()
        try {
            assertNotNull(ShotRules.safeFile(root, "kairema-work/game", "index.html"))
            assertNotNull(ShotRules.safeFile(root, "kairema-work/game", "./index.html"))
            assertNotNull(ShotRules.safeFile(root, File(root, "kairema-work/game").path, "index.html"))
            assertNotNull(ShotRules.safeFile(root, "", "kairema-work/game/index.html"))
        } finally { base.deleteRecursively() }
    }

    @Test fun safeFileRejectsEscapes() {
        val (base, root, outside) = tree()
        try {
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "../../outside/secret.html"))
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "../game/index.html"))
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "/etc/passwd"))
            assertNull(ShotRules.safeFile(root, "kairema-work/game", ""))
            assertNull(ShotRules.safeFile(root, File(outside.path).path, "secret.html"))
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "a.txt"))
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "missing.html"))
        } finally { base.deleteRecursively() }
    }

    @Test fun symlinkOutsideIsRejected() {
        val (base, root, outside) = tree()
        try {
            Files.createSymbolicLink(File(root, "kairema-work/game/link.html").toPath(), File(outside, "secret.html").toPath())
            assertNull(ShotRules.safeFile(root, "kairema-work/game", "link.html"))
        } finally { base.deleteRecursively() }
    }

    @Test fun pageMayOpenOnlyFilesInsideSandbox() {
        val (base, root, outside) = tree()
        try {
            assertTrue(ShotRules.allowedUrl(File(root, "kairema-work/game/index.html").toURI().toString(), root))
            assertTrue(ShotRules.allowedUrl("data:text/html,<b>x</b>", root))
            assertFalse(ShotRules.allowedUrl(File(outside, "secret.html").toURI().toString(), root))
            assertFalse(ShotRules.allowedUrl("file:///etc/passwd", root))
            assertFalse(ShotRules.allowedUrl("https://example.com/x.js", root))
            assertFalse(ShotRules.allowedUrl("http://127.0.0.1:8080/", root))
            assertFalse(ShotRules.allowedUrl("content://com.android.providers/x", root))
            assertFalse(ShotRules.allowedUrl("javascript:alert(1)", root))
            assertFalse(ShotRules.allowedUrl("file://" + root.path + "-evil/x", root))
        } finally { base.deleteRecursively() }
    }

    @Test fun inlineLimit() {
        assertTrue(ShotRules.inlineOk(1))
        assertTrue(ShotRules.inlineOk(ShotRules.INLINE_MAX))
        assertFalse(ShotRules.inlineOk(0))
        assertFalse(ShotRules.inlineOk(ShotRules.INLINE_MAX + 1))
    }

    @Test fun stepsParseValidLine() {
        val ok = ShotSteps.parse("tap:120,300;key:Enter;wait:500;shot")
        assertNotNull(ok)
        assertEquals(4, ok!!.size)
        assertEquals(ShotStep.Tap(120, 300), ok[0])
        assertEquals(ShotStep.Key("Enter"), ok[1])
        assertEquals(ShotStep.Wait(500), ok[2])
        assertEquals(ShotStep.Frame, ok[3])
    }

    @Test fun stepsRejectBadInput() {
        assertNull(ShotSteps.parse(""))
        assertNull(ShotSteps.parse("tap:-1,5"))
        assertNull(ShotSteps.parse("tap:5"))
        assertNull(ShotSteps.parse("key:Enter;rm"))
        assertNull(ShotSteps.parse("key:Ente r"))
        assertNull(ShotSteps.parse("wait:4000"))
        assertNull(ShotSteps.parse("js:alert(1)"))
        assertNull(ShotSteps.parse("shot;shot;shot;shot;shot;shot;shot"))
        assertNull(ShotSteps.parse((1..31).joinToString(";") { "wait:1" }))
        assertNull(ShotSteps.parse("wait:3000;wait:3000;wait:3000;wait:3000;wait:3000;wait:3000"))
    }

    @Test fun keyScriptUsesOnlyCheckedName() {
        assertTrue(ShotSteps.keyScript("ArrowLeft").contains("'ArrowLeft'"))
        assertTrue(ShotSteps.keyScript("Space").contains("' '"))
    }
}
