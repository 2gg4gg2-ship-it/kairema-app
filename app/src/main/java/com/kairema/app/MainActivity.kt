package com.kairema.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import com.kairema.app.attach.Attach
import com.kairema.app.bridge.Bridge
import com.kairema.app.bridge.Guard
import com.kairema.app.data.DbBridge
import com.kairema.app.search.SearchBridge
import com.kairema.app.service.AppState
import com.kairema.app.service.Notifier
import com.kairema.app.share.Inbox
import com.kairema.app.system.SystemBridge

/**
 * Оболочка: показывает интерфейс из assets/index.html.
 * Следующие шаги добавят сюда мост между кнопками интерфейса и нативным кодом.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraUri: Uri? = null
    private var sys: SystemBridge? = null
    private var attach: Attach? = null
    private var pendingChooser: WebChromeClient.FileChooserParams? = null
    private var askedMedia = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val bg = Color.parseColor("#0B0B0C")

        web = WebView(this)
        web.setBackgroundColor(bg)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false // страницы из assets (file:///android_asset) это не затрагивает; чужие файлы WebView не читает
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false // заставка с видео запускается сама
        }

        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                // Токен защиты моста уходит только в главный фрейм; затем размеры, тема и входящее «Поделиться».
                web.evaluateJavascript(Guard.script(), null)
                sys?.push()
                if (Inbox.has()) web.evaluateJavascript(INBOX_JS, null)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.scheme == "file") return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (_: Exception) {
                }
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            /** Прозрачный постер: без него WebView рисует серый квадрат с иконкой play до первого кадра заставки. */
            override fun getDefaultVideoPoster(): Bitmap =
                Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                cameraUri = null
                // Камера и фото: сначала просим разрешение (оно же появится в настройках Android), потом открываем выбор.
                val need = when {
                    params.isCaptureEnabled && !granted(Manifest.permission.CAMERA) -> arrayOf(Manifest.permission.CAMERA)
                    !params.isCaptureEnabled && !askedMedia && !granted(mediaPermission()) -> {
                        askedMedia = true
                        arrayOf(mediaPermission())
                    }
                    else -> null
                }
                if (need != null) {
                    pendingChooser = params
                    requestPermissions(need, REQ_MEDIA)
                    return true
                }
                return launchChooser(params)
            }
        }

        web.addJavascriptInterface(Bridge(this, web), "KairemaBridge")
        web.addJavascriptInterface(DbBridge(this), "KairemaDb")
        web.addJavascriptInterface(SearchBridge(this), "KairemaSearch")
        attach = Attach(this, web).also { web.addJavascriptInterface(it, "KairemaAttach") }
        // Контейнер для WebView: его отступы = системные панели и клавиатура (считает SystemBridge).
        val root = FrameLayout(this)
        root.setBackgroundColor(bg)
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        sys = SystemBridge(this, web, root).also {
            web.addJavascriptInterface(it, "KairemaSysBridge")
            it.setup()
        }
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIFY)
        }
        setContentView(root)
        Inbox.accept(this, intent)
        web.loadUrl("file:///android_asset/ui/index.html")
    }

    // Видимость нужна, чтобы «ответ готов» приходило уведомлением только когда приложение свёрнуто или экран выключен.
    override fun onStart() {
        super.onStart()
        AppState.visible = true
        Notifier.clear(this)
        // Интерфейс узнаёт, что приложение на экране: в фоне куски ответа копятся и показываются пачкой при возврате.
        web.evaluateJavascript("window.KairemaNative&&KairemaNative.life(true)", null)
    }

    override fun onStop() {
        AppState.visible = false
        web.evaluateJavascript("window.KairemaNative&&KairemaNative.life(false)", null)
        super.onStop()
    }

    // WebView не рисует и не пересчитывает разметку, пока окно свёрнуто. Таймеры JS и агент при этом продолжают работать.
    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun mediaPermission() =
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE

    private fun launchChooser(params: WebChromeClient.FileChooserParams): Boolean {
        val camera = if (params.isCaptureEnabled && granted(Manifest.permission.CAMERA)) cameraIntent() else null
        return try {
            startActivityForResult(camera ?: params.createIntent(), REQ_FILE)
            true
        } catch (_: Exception) {
            discardCamera()
            try {
                startActivityForResult(params.createIntent(), REQ_FILE)
                true
            } catch (_: Exception) {
                fileCallback?.onReceiveValue(null)
                fileCallback = null
                false
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_MEDIA) {
            val p = pendingChooser
            pendingChooser = null
            if (p != null) launchChooser(p)
        }
    }

    // Приложение уже открыто, а в него снова «поделились»: забираем текст и просим интерфейс его показать.
    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (Inbox.accept(this, intent)) web.evaluateJavascript(INBOX_JS, null)
    }

    // Тема телефона сменилась: сообщаем интерфейсу (uiMode обрабатывается без пересоздания окна).
    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        sys?.push()
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == Attach.REQ) {
            attach?.onResult(resultCode, data)
        } else if (requestCode == REQ_FILE) {
            val cam = cameraUri
            val result: Array<Uri>? = if (cam != null) {
                if (resultCode == RESULT_OK) {
                    arrayOf(cam)
                } else {
                    discardCamera()
                    null
                }
            } else {
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            }
            cameraUri = null
            fileCallback?.onReceiveValue(result)
            fileCallback = null
        } else {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    // Камера: снимок сохраняется в галерею и передаётся в интерфейс как файл.
    private fun cameraIntent(): Intent? = try {
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "kairema_" + System.currentTimeMillis() + ".jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
        }
        val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        cameraUri = uri
        if (uri == null) null else Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
    } catch (_: Exception) {
        null
    }

    private fun discardCamera() {
        val uri = cameraUri ?: return
        cameraUri = null
        try {
            contentResolver.delete(uri, null, null)
        } catch (_: Exception) {
        }
    }

    // Кнопка «Назад»: сначала закрываем верхнюю шторку, меню или подэкран интерфейса.
    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        web.evaluateJavascript(BACK_JS) { handled ->
            if (handled != "true") finish()
        }
    }

    private companion object {
        const val REQ_FILE = 1
        const val REQ_MEDIA = 7103
        const val REQ_NOTIFY = 7105
        const val INBOX_JS = "window.Inbox&&Inbox.check()"
        const val BACK_JS = """(function(){
            var a=document.querySelectorAll('.pbg,.sheet-bg,.spg');
            if(!a.length)return false;
            var t=a[a.length-1];
            if(t.close)t.close();else t.remove();
            return true;})()"""
    }
}
