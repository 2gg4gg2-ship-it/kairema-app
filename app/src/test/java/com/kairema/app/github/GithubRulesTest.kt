package com.kairema.app.github

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class GithubRulesTest {
    @Test fun parsesRepoForms() {
        assertEquals("owner/repo", GithubRules.parseRepo("owner/repo"))
        assertEquals("owner/repo", GithubRules.parseRepo("  owner/repo  "))
        assertEquals("owner/repo", GithubRules.parseRepo("https://github.com/owner/repo"))
        assertEquals("owner/repo", GithubRules.parseRepo("https://github.com/owner/repo.git"))
        assertEquals("owner/repo", GithubRules.parseRepo("git@github.com:owner/repo.git"))
        assertEquals("owner/repo", GithubRules.parseRepo("https://github.com/owner/repo/tree/main/src"))
        assertEquals("owner/repo", GithubRules.parseRepo("https://github.com/owner/repo?tab=readme#x"))
    }

    @Test fun rejectsBadInput() {
        assertNull(GithubRules.parseRepo(""))
        assertNull(GithubRules.parseRepo("owner"))
        assertNull(GithubRules.parseRepo("owner/repo/extra"))
        assertNull(GithubRules.parseRepo("../etc"))
        assertNull(GithubRules.parseRepo("owner/.."))
        assertNull(GithubRules.parseRepo("https://evil.com/owner/repo"))
        assertNull(GithubRules.parseRepo("owner/rep o"))
        assertEquals("owner/repo", GithubRules.parseRepo("https://github.com/owner/repo?x=../../"))
        assertNull(GithubRules.parseRepo("a".repeat(301)))
    }

    @Test fun folderNameIsSafe() {
        assertEquals("my_repo_", GithubRules.folderName("owner/my repo!"))
        assertEquals("hidden", GithubRules.folderName("owner/.hidden"))
        assertEquals("kairema-app", GithubRules.folderName("2gg4gg2-ship-it/kairema-app"))
        val long = GithubRules.folderName("o/" + "x".repeat(200))
        assertTrue(long.length <= 60)
        assertFalse(long.contains('/'))
    }

    @Test fun movesWrapperFolderContents() {
        val base = File(System.getProperty("java.io.tmpdir"), "gh-test-" + System.nanoTime()).apply { mkdirs() }
        try {
            val src = File(base, "src").apply { mkdirs() }
            val wrap = File(src, "owner-repo-abc123").apply { mkdirs() }
            File(wrap, "a.txt").writeText("A")
            File(wrap, "sub").apply { mkdirs() }
            File(wrap, "sub/b.txt").writeText("B")
            val dest = File(base, "dest")
            assertEquals(2, GithubRules.moveTopFolder(src, dest))
            assertEquals("A", File(dest, "a.txt").readText())
            assertEquals("B", File(dest, "sub/b.txt").readText())
            assertFalse(src.exists())
        } finally {
            base.deleteRecursively()
        }
    }

    @Test fun movesFilesWithoutWrapper() {
        val base = File(System.getProperty("java.io.tmpdir"), "gh-test-" + System.nanoTime()).apply { mkdirs() }
        try {
            val src = File(base, "src").apply { mkdirs() }
            File(src, "x.txt").writeText("X")
            File(src, "y.txt").writeText("Y")
            val dest = File(base, "dest")
            assertEquals(2, GithubRules.moveTopFolder(src, dest))
            assertEquals("X", File(dest, "x.txt").readText())
            assertEquals("Y", File(dest, "y.txt").readText())
        } finally {
            base.deleteRecursively()
        }
    }
}
