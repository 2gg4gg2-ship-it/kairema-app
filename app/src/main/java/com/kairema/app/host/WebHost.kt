package com.kairema.app.host

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.view.ViewGroup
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
import com.kairema.app.service.KeepAliveService
import com.kairema.app.share.Inbox
import com.kairema.app.system.SystemBridge

/**
 * Одно окно WebView на всё приложение. Владеет им процесс: пока работает служба переднего плана
 * (KeepAliveService: агент, ответ модели), окно живёт и без открытого экрана, и JavaScript продолжает задачу.
 * Экран (MainActivity) только прикрепляет окно при открытии и отсоединяет при закрытии.
 *
 * Все мосты создаются один раз и привязаны к приложению, а не к экрану. Действия, которым нужен экран
 * (выбор файла, разрешения, ориентация, печать), берут его из [activity]; если экрана нет, они тихо не выполняются.
 */
object WebHost {
    const val REQ_FILE = 1
    const val REQ_MEDIA = 7103
    const val INBOX_JS = "window.Inbox&&Inbox.check()"
    /* Новый чат с ярлыка или виджета: та же функция, что у кнопки «Новый чат» в интерфейсе. */
    /* Chx объявлен как const верхнего уровня (не свойство window), поэтому проверяем через typeof. */
    const val NEW_CHAT_JS = "(function(){try{if(typeof Chx!=='undefined'&&Chx.newChat){Chx.newChat();if(typeof apiView==='function')apiView();}}catch(e){}})()"
    const val BACK_JS = """(function(){
            var a=document.querySelectorAll('.pbg,.sheet-bg,.spg');
            if(!a.length)return false;
            var t=a[a.length-1];
            if(t.close)t.close();else t.remove();
            return true;})()"""

    /** Экран, который сейчас показывает окно; null, если экран закрыт (окно могло остаться в службе). */
    @Volatile
    var activity: Activity? = null
        private set

    /** Страница интерфейса загружена; до этого запрос «Новый чат» ждёт в pendingNewChat. */
    @Volatile
    private var pageReady = false
    @Volatile
    private var pendingNewChat = false

    private lateinit var app: Context
    private var web: WebView? = null
    private var sys: SystemBridge? = null
    private var attach: Attach? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraUri: Uri? = null
    private var pendingChooser: WebChromeClient.FileChooserParams? = null
    private var askedMedia = false

    /** Окно, если оно сейчас существует. */
    val webView: WebView?
        get() = web

    /** Создаёт окно, если его ещё нет. Загрузка страницы стартует один раз, на всё время жизни окна. */
    @SuppressLint("SetJavaScriptEnabled")
    fun ensure(ctx: Context): WebView {
        web?.let { return it }
        app = ctx.applicationContext
        val w = WebView(app)
        w.setBackgroundColor(Color.parseColor("#0B0B0C"))
        with(w.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false // страницы из assets (file:///android_asset) это не затрагивает; чужие файлы WebView не читает
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false // заставка с видео запускается сама
        }

        w.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                // Токен защиты моста уходит только в главный фрейм; затем размеры, тема и входящее «Поделиться».
                w.evaluateJavascript(Guard.script(), null)
                sys?.push()
                if (Inbox.has()) w.evaluateJavascript(INBOX_JS, null)
                pageReady = true
                if (pendingNewChat) {
                    pendingNewChat = false
                    w.evaluateJavascript(NEW_CHAT_JS, null)
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.scheme == "file") return false
                try {
                    app.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (_: Exception) {
                }
                return true
            }
        }

        w.webChromeClient = object : WebChromeClient() {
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
                    val a = activity
                    if (a == null) {
                        // Экрана нет (приложение свёрнуто): выбор файла сейчас невозможен
                        fileCallback?.onReceiveValue(null)
                        fileCallback = null
                        return true
                    }
                    pendingChooser = params
                    a.requestPermissions(need, REQ_MEDIA)
                    return true
                }
                return launchChooser(params)
            }
        }

        val s = SystemBridge(w)
        sys = s
        val at = Attach(app, w)
        attach = at
        w.addJavascriptInterface(Bridge(app, w), "KairemaBridge")
        w.addJavascriptInterface(DbBridge(app), "KairemaDb")
        w.addJavascriptInterface(SearchBridge(app), "KairemaSearch")
        w.addJavascriptInterface(at, "KairemaAttach")
        w.addJavascriptInterface(s, "KairemaSysBridge")
        web = w
        w.loadUrl("file:///android_asset/ui/index.html")
        return w
    }

    /** Экран открыт: окно переезжает в его корневой слой, системные отступы привязываются к этому экрану. */
    fun attachTo(a: Activity, root: FrameLayout) {
        val w = web ?: return
        (w.parent as? ViewGroup)?.removeView(w)
        root.addView(w, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        activity = a
        sys?.bind(a, root)
        sys?.push()
        if (Inbox.has()) w.evaluateJavascript(INBOX_JS, null)
    }

    /** Экран закрывается: окно отцепляется от экрана, но не уничтожается (если идёт задача). */
    fun detach(a: Activity) {
        if (activity !== a) return
        activity = null
        sys?.unbind()
        web?.let { (it.parent as? ViewGroup)?.removeView(it) }
    }

    /** Окно уничтожаем, только когда нет ни экрана, ни задачи: иначе агент оборвётся. Вызывается при конце задачи и при закрытии экрана. */
    fun releaseIfIdle() {
        val w = web ?: return
        if (HostRules.keepWebView(activity != null, KeepAliveService.busy())) return
        (w.parent as? ViewGroup)?.removeView(w)
        w.stopLoading()
        w.destroy()
        web = null
        pageReady = false
        sys = null
        attach = null
        fileCallback = null
        pendingChooser = null
        cameraUri = null
    }

    /** Интерфейсу сообщается, что приложение на экране (или ушло в фон). */
    fun life(on: Boolean) {
        web?.evaluateJavascript("window.KairemaNative&&KairemaNative.life($on)", null)
    }

    /** Экран свёрнут. Пока идёт задача, окно не усыпляем: иначе JavaScript замедляется и агент встаёт. */
    fun pause() {
        if (KeepAliveService.busy()) return
        web?.onPause()
    }

    fun resume() {
        web?.onResume()
    }

    /** Размеры и тема телефона изменились. */
    fun pushSystem() {
        sys?.push()
    }

    /** Пришло новое «Поделиться» при открытом приложении. */
    fun inboxArrived() {
        web?.evaluateJavascript(INBOX_JS, null)
    }

    /** Ярлык или виджет «Новый чат»: если страница готова, открываем сразу, иначе — когда она загрузится. */
    fun openNewChat() {
        val w = web
        if (w == null || !pageReady) {
            pendingNewChat = true
            return
        }
        w.evaluateJavascript(NEW_CHAT_JS, null)
    }

    /** Кнопка «Назад»: сначала закрываем верхнюю шторку, меню или подэкран. Результат «true» значит, что закрыли. */
    fun back(done: (String) -> Unit) {
        val w = web
        if (w == null) {
            done("false")
            return
        }
        w.evaluateJavascript(BACK_JS) { v -> done(v ?: "false") }
    }

    /** Ответы на выбор файла и на вложения. Возвращает true, если результат наш. */
    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode == Attach.REQ) {
            attach?.onResult(resultCode, data)
            return true
        }
        if (requestCode != REQ_FILE) return false
        val cam = cameraUri
        val result: Array<Uri>? = if (cam != null) {
            if (resultCode == Activity.RESULT_OK) {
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
        return true
    }

    /** Разрешение на фото выдано (или отказано): открываем выбор, который ждал. */
    fun onMediaPermission() {
        val p = pendingChooser ?: return
        pendingChooser = null
        launchChooser(p)
    }

    private fun launchChooser(params: WebChromeClient.FileChooserParams): Boolean {
        val a = activity
        if (a == null) {
            fileCallback?.onReceiveValue(null)
            fileCallback = null
            return false
        }
        val camera = if (params.isCaptureEnabled && granted(Manifest.permission.CAMERA)) cameraIntent() else null
        return try {
            a.startActivityForResult(camera ?: params.createIntent(), REQ_FILE)
            true
        } catch (_: Exception) {
            discardCamera()
            try {
                a.startActivityForResult(params.createIntent(), REQ_FILE)
                true
            } catch (_: Exception) {
                fileCallback?.onReceiveValue(null)
                fileCallback = null
                false
            }
        }
    }

    private fun granted(p: String) = app.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun mediaPermission() =
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE

    // Камера: снимок сохраняется в галерею и передаётся в интерфейс как файл.
    private fun cameraIntent(): Intent? = try {
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "kairema_" + System.currentTimeMillis() + ".jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
        }
        val uri = app.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        cameraUri = uri
        if (uri == null) null else Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
    } catch (_: Exception) {
        null
    }

    private fun discardCamera() {
        val uri = cameraUri ?: return
        cameraUri = null
        try {
            app.contentResolver.delete(uri, null, null)
        } catch (_: Exception) {
        }
    }
}
