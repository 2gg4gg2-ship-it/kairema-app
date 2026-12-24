package com.kairema.app
import com.kairema.app.remote.RemoteServer

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.widget.FrameLayout
import com.kairema.app.host.WebHost
import com.kairema.app.service.AppState
import com.kairema.app.service.Notifier
import com.kairema.app.share.Inbox
import com.kairema.app.widget.NewChat

/**
 * Экран приложения. Окно интерфейса (WebView) принадлежит процессу, см. host/WebHost.
 * Экран его показывает и прячет. Если идёт задача (служба переднего плана), закрытый экран окно не уничтожает:
 * агент продолжает работать, а при возврате интерфейс показывает текущее состояние.
 */
class MainActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Inbox.accept(this, intent)
        WebHost.ensure(this)
        RemoteServer.start(applicationContext)
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#0B0B0C"))
        WebHost.attachTo(this, root)
        setContentView(root)
        if (NewChat.wants(intent)) WebHost.openNewChat()
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFY)
        }
    }

    // Видимость нужна, чтобы «ответ готов» приходило уведомлением только когда приложение свёрнуто или экран выключен.
    override fun onStart() {
        super.onStart()
        AppState.visible = true
        Notifier.clear(this)
        // Интерфейс узнаёт, что приложение на экране: в фоне куски ответа копятся и показываются пачкой при возврате.
        WebHost.life(true)
    }

    override fun onStop() {
        AppState.visible = false
        WebHost.life(false)
        super.onStop()
    }

    // WebView не рисует и не пересчитывает разметку, пока окно свёрнуто. Таймеры JS и агент при этом продолжают работать.
    override fun onPause() {
        WebHost.pause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        WebHost.resume()
    }

    override fun onDestroy() {
        // Экран уходит, окно остаётся в процессе, если идёт задача; иначе его уничтожаем.
        WebHost.detach(this)
        WebHost.releaseIfIdle()
        super.onDestroy()
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == WebHost.REQ_MEDIA) WebHost.onMediaPermission()
    }

    // Приложение уже открыто, а в него снова «поделились»: забираем текст и просим интерфейс его показать.
    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (Inbox.accept(this, intent)) WebHost.inboxArrived()
        if (NewChat.wants(intent)) WebHost.openNewChat()
    }

    // Тема телефона сменилась: сообщаем интерфейсу (uiMode обрабатывается без пересоздания окна).
    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        WebHost.pushSystem()
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (!WebHost.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    // Кнопка «Назад»: сначала закрываем верхнюю шторку, меню или подэкран интерфейса.
    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        WebHost.back { handled -> if (handled != "true") finish() }
    }

    private companion object {
        const val REQ_NOTIFY = 7105
    }
}
