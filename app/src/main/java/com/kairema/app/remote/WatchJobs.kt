package com.kairema.app.remote

import java.security.SecureRandom

/**
 * Задания от часов. Запрос отвечает сразу jobId, ответ модели часы забирают отдельным запросом.
 * Так длинный ответ не держит соединение открытым, а повторный запрос часов не запускает второй расход.
 * Чистая логика, проверяется в WatchJobsTest.
 */
class WatchJobs(
    private val ttlMs: Long = 10 * 60_000L,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    enum class State { RUNNING, DONE, FAILED }

    data class Job(val id: String, val state: State, val text: String, val error: String, val createdMs: Long)

    private val rnd = SecureRandom()
    private val jobs = LinkedHashMap<String, Job>()

    @Synchronized
    fun create(): String {
        prune()
        val bytes = ByteArray(8)
        rnd.nextBytes(bytes)
        val id = bytes.joinToString("") { "%02x".format(it) }
        jobs[id] = Job(id, State.RUNNING, "", "", clock())
        return id
    }

    @Synchronized
    fun finish(id: String, text: String) {
        val j = jobs[id] ?: return
        jobs[id] = j.copy(state = State.DONE, text = text)
    }

    @Synchronized
    fun fail(id: String, error: String) {
        val j = jobs[id] ?: return
        jobs[id] = j.copy(state = State.FAILED, error = error)
    }

    @Synchronized
    fun get(id: String): Job? {
        prune()
        return jobs[id]
    }

    private fun prune() {
        val now = clock()
        val it = jobs.values.iterator()
        while (it.hasNext()) {
            if (now - it.next().createdMs > ttlMs) it.remove()
        }
    }
}
