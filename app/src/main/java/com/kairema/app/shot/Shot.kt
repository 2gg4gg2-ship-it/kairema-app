package com.kairema.app.shot

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Снимок HTML-страницы агента: открывает файл в скрытом WebView, ждёт отрисовку и отдаёт JPEG в base64.
 * Страница изолирована: моста JS нет (addJavascriptInterface не вызывается), сеть и файлы вне песочницы запрещены (ShotRules.allowedUrl),
 * localStorage выключен. Работает на главном потоке. Обратный вызов ровно один раз: снимок или текст ошибки.
 */
object Shot {
    private val main = Handler(Looper.getMainLooper())
    private const val TIMEOUT_MS = 15000L
    private const val TIMEOUT_MAX_MS = 60000L

    /** Один кадр страницы: ответ JPEG в base64 или текст ошибки. */
    fun capture(ctx: Context, root: File, file: File, w: Int, h: Int, waitMs: Int, cb: (String?, String?) -> Unit) {
        play(ctx, root, file, w, h, waitMs, listOf(ShotStep.Frame)) { frames, err ->
            cb(frames?.firstOrNull(), err)
        }
    }

    /**
     * Игра: шаги по порядку (нажатие, клавиша, пауза, кадр). Если кадров не запрошено, берётся один в конце.
     * Ответ: список кадров JPEG в base64 или текст ошибки. Обратный вызов ровно один раз.
     */
    fun play(ctx: Context, root: File, file: File, w: Int, h: Int, waitMs: Int, steps: List<ShotStep>, cb: (List<String>?, String?) -> Unit) {
        main.post {
            val wv = try { WebView(ctx) } catch (e: Exception) {
                cb(null, "не удалось открыть страницу: " + e.message)
                return@post
            }
            val frames = ArrayList<String>()
            var done = false
            var loaded = false
            fun finish(res: List<String>?, err: String?) {
                if (done) return
                done = true
                try { wv.stopLoading(); wv.destroy() } catch (_: Exception) {}
                cb(res, err)
            }
            fun grab(): String? {
                return try {
                    wv.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
                    wv.layout(0, 0, w, h)
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    val c = Canvas(bmp)
                    c.drawColor(Color.WHITE)
                    wv.draw(c)
                    val bos = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, 85, bos)
                    bmp.recycle()
                    Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
                } catch (e: Exception) {
                    null
                }
            }
            fun runSteps(i: Int) {
                if (done) return
                if (i >= steps.size) {
                    if (frames.isEmpty()) {
                        val b = grab()
                        if (b == null) finish(null, "снимок не получился") else { frames.add(b); finish(frames, null) }
                    } else {
                        finish(frames, null)
                    }
                    return
                }
                when (val st = steps[i]) {
                    is ShotStep.Frame -> {
                        val b = grab()
                        if (b == null) { finish(null, "снимок не получился"); return }
                        frames.add(b)
                        runSteps(i + 1)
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
            wv.webChromeClient = WebChromeClient()
            wv.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    if (ShotRules.allowedUrl(request.url.toString(), root)) return null
                    return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }

                override fun onPageFinished(view: WebView, url: String) {
                    if (loaded) return
                    loaded = true
                    main.postDelayed({ runSteps(0) }, waitMs.toLong())
                }
            }
            val total = steps.sumOf { if (it is ShotStep.Wait) it.ms.toLong() else 0L }
            val limit = minOf(TIMEOUT_MAX_MS, TIMEOUT_MS + waitMs + total + ShotSteps.STEP_GAP_MS * steps.size)
            main.postDelayed({ if (!done) finish(null, "страница не ответила вовремя") }, limit)
            wv.loadUrl(Uri.fromFile(file).toString())
        }
    }
}
