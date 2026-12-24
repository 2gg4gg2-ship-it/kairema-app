package com.kairema.app.widget

import android.content.Context
import android.content.Intent
import com.kairema.app.MainActivity

/**
 * Общий вход для ярлыка и виджета «Новый чат»: открывает экран приложения и просит интерфейс создать новый чат.
 * Ярлык шлёт действие ACTION (и extra EXTRA="true" строкой), виджет — то же намерение через PendingIntent.
 */
object NewChat {
    const val ACTION = "com.kairema.app.NEW_CHAT"
    const val EXTRA = "kairema_new_chat"

    fun intent(ctx: Context): Intent = Intent(ctx, MainActivity::class.java)
        .setAction(ACTION)
        .putExtra(EXTRA, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** Пришло ли намерение «Новый чат». Extra может прийти как логическое значение или как строка «true» (из shortcuts.xml). */
    fun wants(i: Intent?): Boolean {
        if (i == null) return false
        if (i.action == ACTION) return true
        return i.getBooleanExtra(EXTRA, false) || i.getStringExtra(EXTRA) == "true"
    }
}
