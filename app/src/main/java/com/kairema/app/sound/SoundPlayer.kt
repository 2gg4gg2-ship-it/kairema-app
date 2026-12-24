package com.kairema.app.sound

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import com.kairema.app.R

/**
 * Короткие звуки событий через SoundPool (файлы в res/raw, без интернета).
 * Аудио-фокус не запрашивается: SoundPool.play его не берёт, поэтому музыка в фоне не глохнет.
 * Usage = «звуковое сопровождение» (как у системных звуков интерфейса), громкость следует за системной.
 */
object SoundPlayer {
    private var pool: SoundPool? = null
    private val ids = HashMap<String, Int>()
    private val ready = HashSet<Int>()

    @Synchronized
    private fun ensure(ctx: Context): SoundPool {
        pool?.let { return it }
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val p = SoundPool.Builder().setMaxStreams(3).setAudioAttributes(attrs).build()
        p.setOnLoadCompleteListener { _, id, status ->
            if (status == 0) synchronized(SoundPlayer) { ready.add(id) }
        }
        ids["send"] = p.load(ctx, R.raw.snd_send, 1)
        ids["done"] = p.load(ctx, R.raw.snd_done, 1)
        ids["error"] = p.load(ctx, R.raw.snd_error, 1)
        pool = p
        return p
    }

    /** Звук ещё грузится при первом вызове: тогда он пропускается, следующие уже звучат. */
    @Synchronized
    fun play(ctx: Context, name: String, level: Int) {
        if (!SoundRules.known(name)) return
        val vol = SoundRules.volume(level)
        if (vol <= 0f) return
        val p = ensure(ctx)
        val id = ids[name] ?: return
        if (!ready.contains(id)) return
        p.play(id, vol, vol, 1, 0, 1f)
    }
}
