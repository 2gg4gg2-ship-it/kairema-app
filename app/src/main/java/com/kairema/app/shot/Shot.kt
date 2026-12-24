package com.kairema.app.shot

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Снимок HTML-страницы агента: открывает файл в WebView, ждёт отрисовку и отдаёт JPEG в base64.
 * Страница изолирована: моста JS нет, сеть и файлы вне разрешённой папки запрещены, localStorage выключен.
 * WebView прикрепляется к окну Activity почти прозрачным: без окна Chromium не рисует страницу и снимок пустой.
 * Пустой (однотонный) кадр не отдаётся: несколько повторов, потом понятная ошибка. Работает на главном потоке.
 * Обратный вызов ровно один раз.
 */
object Shot {
    private val main = Handler(Looper.getMainLooper())
    private const val TIMEOUT_MS = 15000L
    private const val TIMEOUT_MAX_MS = 60000L
    private const val BLANK_RETRY_MS = 400L
    private const val BLANK_TRIES = 3

    /** Один кадр страницы: ответ JPEG в base64 или текст ошибки. */
    fun capture(ctx: Context, root: File, file: File, w: Int, h: Int, waitMs: Int, cb: (String?, String?) -> Unit) {
        play(ctx, root, file, w, h, waitMs, listOf(ShotStep.Frame)) { frames, err ->
            cb(frames?.firstOrNull(), err)
        }
    }

    /**
     * Игра: шаги по порядку (нажатие, клавиша, пауза, кадр). Если кадров не запрошено, берётся один в конце.
     * Ответ: список кадров JPEG в base64 или текст ошибки.
     */
    fun play(ctx: Context, root: File, file: File, w: Int, h: Int, waitMs: Int, steps: List<ShotStep>, cb: (List<String>?, String?) -> Unit) {
        main.post {
            val wv = try { WebView(ctx) } catch (e: Exception) {
                cb(null, "не удалось открыть страницу: " + e.message)
                return@post
            }
            // Прикрепляем почти прозрачным на весь кадр: WebView без окна не рисует страницу.
            var attached = false
            val host = ctx as? Activity
            if (host != null) {
                try {
                    wv.alpha = 0.02f
                    wv.isClickable = false
                    wv.isFocusable = false
                    (host.window.decorView as ViewGroup).addView(wv, FrameLayout.LayoutParams(w, h))
                    attached = true
                } catch (_: Exception) {
                    attached = false
                }
            }
            val frames = ArrayList<String>()
            var done = false
            var loaded = false
            fun finish(res: List<String>?, err: String?) {
                if (done) return
                done = true
                try {
                    if (attached) (wv.parent as? ViewGroup)?.removeView(wv)
                    wv.stopLoading()
                    wv.destroy()
                } catch (_: Exception) {}
                cb(res, err)
            }
            fun grab(): Pair<String?, Boolean> {
                return try {
                    wv.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
                    wv.layout(0, 0, w, h)
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    val c = Canvas(bmp)
                    c.drawColor(Color.WHITE)
                    wv.draw(c)
                    val blank = isBlank(bmp)
                    val bos = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, 85, bos)
                    bmp.recycle()
                    Pair(Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP), blank)
                } catch (e: Exception) {
                    Pair(null, false)
                }
            }
            fun grabAsync(attempt: Int, next: (String?, String?) -> Unit) {
                if (done) return
                val (b, blank) = grab()
                when {
                    b == null -> next(null, "снимок не получился")
                    !blank -> next(b, null)
                    attempt >= BLANK_TRIES -> next(null, "страница не отрисовалась: снимок пустой (проверь, что файл открывается и на нём есть содержимое)")
                    else -> main.postDelayed({ grabAsync(attempt + 1, next) }, BLANK_RETRY_MS)
                }
            }
            fun runSteps(i: Int) {
                if (done) return
                if (i >= steps.size) {
                    if (frames.isEmpty()) {
                        grabAsync(0) { b, err ->
                            if (b == null) finish(null, err) else { frames.add(b); finish(frames, null) }
                        }
                    } else {
                        finish(frames, null)
                    }
                    return
                }
                when (val st = steps[i]) {
                    is ShotStep.Frame -> grabAsync(0) { b, err ->
                        if (b == null) finish(null, err) else { frames.add(b); runSteps(i + 1) }
                    }
                    is ShotStep.Wait -> main.postDelayed({ runSteps(i + 1) }, st.ms.toLong())
                    is ShotStep.Tap -> {
                        wv.evaluateJavascript(ShotSteps.tapScript(st.x, st.y), null)
                        main.postDelayed({ runSteps(i + 1) }, ShotSteps.STEP_GAP_MS)
                    }
                    is ShotStep.Key -> {
                        wv.evaluateJavascript(ShotSteps.keyScript(st.k), null)
                        main.postDelayed({ runSteps(i + 1) }, ShotSteps.STEP_GAP_MS)
                    }
                }
            }
            val s = wv.settings
            s.javaScriptEnabled = true
            s.domStorageEnabled = false
            s.databaseEnabled = false
            s.allowFileAccess = true
            s.allowContentAccess = false
            s.allowFileAccessFromFileURLs = false
            s.allowUniversalAccessFromFileURLs = false
            wv.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            wv.setBackgroundColor(Color.WHITE)
            wv.webChromeClient = WebChromeClient()
            wv.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    if (ShotRules.allowedUrl(request.url.toString(), root)) return null
                    return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }

                override fun onPageFinished(view: WebView, url: String) {
                    if (loaded) return
                    loaded = true
                    // Ждём, пока WebView реально нарисует текущее состояние, и только потом даём время на старт игры.
                    view.postVisualStateCallback(1L, object : WebView.VisualStateCallback() {
                        override fun onComplete(requestId: Long) {
                            main.postDelayed({ runSteps(0) }, waitMs.toLong())
                        }
                    })
                }
            }
            val total = steps.sumOf { if (it is ShotStep.Wait) it.ms.toLong() else 0L }
            val limit = minOf(TIMEOUT_MAX_MS, TIMEOUT_MS + waitMs + total + ShotSteps.STEP_GAP_MS * steps.size)
            main.postDelayed({ if (!done) finish(null, "страница не ответила вовремя") }, limit)
            wv.loadUrl(Uri.fromFile(file).toString())
        }
    }

    /** Однотонный кадр: все пиксели одного цвета. Проверяются все пиксели, но с выходом на первом отличии. */
    private fun isBlank(bmp: Bitmap): Boolean {
        val first = bmp.getPixel(0, 0)
        for (y in 0 until bmp.height) {
            for (x in 0 until bmp.width) {
                if (bmp.getPixel(x, y) != first) return false
            }
        }
        return true
    }
}
