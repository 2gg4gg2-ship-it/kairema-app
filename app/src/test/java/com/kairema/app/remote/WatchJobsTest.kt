package com.kairema.app.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WatchJobsTest {
    @Test fun lifecycleRunningThenDone() {
        val jobs = WatchJobs(clock = { 1_000L })
        val id = jobs.create()
        assertEquals(WatchJobs.State.RUNNING, jobs.get(id)!!.state)
        jobs.finish(id, "ответ")
        val j = jobs.get(id)!!
        assertEquals(WatchJobs.State.DONE, j.state)
        assertEquals("ответ", j.text)
    }

    @Test fun failureKeepsMessage() {
        val jobs = WatchJobs(clock = { 1_000L })
        val id = jobs.create()
        jobs.fail(id, "HTTP 429")
        assertEquals(WatchJobs.State.FAILED, jobs.get(id)!!.state)
        assertEquals("HTTP 429", jobs.get(id)!!.error)
    }

    @Test fun unknownIdIsNull() {
        assertNull(WatchJobs().get("0123456789abcdef"))
    }

    @Test fun oldJobsAreRemoved() {
        var now = 0L
        val jobs = WatchJobs(ttlMs = 1_000L, clock = { now })
        val id = jobs.create()
        now = 1_500L
        assertNull(jobs.get(id))
    }

    @Test fun idsAreUnique() {
        val jobs = WatchJobs()
        val ids = (1..50).map { jobs.create() }.toSet()
        assertEquals(50, ids.size)
    }
}
