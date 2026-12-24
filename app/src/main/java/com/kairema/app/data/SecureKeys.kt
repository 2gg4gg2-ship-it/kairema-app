package com.kairema.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * API-ключи провайдеров. Шифруются AES-GCM, главный ключ лежит в Android Keystore
 * и не покидает защищённое хранилище. В интерфейс (JS) ключи не передаются никогда.
 */
object SecureKeys {
    private const val ALIAS = "kairema_master"
    private const val PREFS = "kairema_keys"

    // Главный ключ и уже расшифрованные ключи держим в памяти процесса: раньше Keystore открывался на каждый запрос,
    // и это замедляло проверку ключа. В интерфейс (JS) значения по-прежнему не передаются.
    @Volatile private var master: SecretKey? = null
    private val plain = ConcurrentHashMap<String, String>()

    private fun masterKey(): SecretKey {
        master?.let { return it }
        synchronized(this) {
            master?.let { return it }
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val found = ks.getKey(ALIAS, null) as? SecretKey
            val key = found ?: run {
                val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
                gen.init(
                    KeyGenParameterSpec.Builder(
                        ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                    )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build()
                )
                gen.generateKey()
            }
            master = key
            return key
        }
    }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(ctx: Context, id: String, secret: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, masterKey())
        val encrypted = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
        val blob = Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
        prefs(ctx).edit().putString(id, blob).apply()
        plain[id] = secret
    }

    fun load(ctx: Context, id: String): String? {
        plain[id]?.let { return it }
        return try {
            val blob = prefs(ctx).getString(id, null) ?: return null
            val raw = Base64.decode(blob, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, masterKey(), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
            val value = String(cipher.doFinal(raw.copyOfRange(12, raw.size)), Charsets.UTF_8)
            plain[id] = value
            value
        } catch (_: Exception) {
            null
        }
    }

    fun delete(ctx: Context, id: String) {
        plain.remove(id)
        prefs(ctx).edit().remove(id).apply()
    }
}
