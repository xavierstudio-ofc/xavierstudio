package com.xavierstudio.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Cangkang aplikasi: menampilkan UI web (assets/) di WebView dan menyediakan
 * jembatan jaringan native (OkHttp) supaya streaming SSE berjalan tanpa batas CORS.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private val calls = ConcurrentHashMap<String, Call>()
    private val pool = Executors.newCachedThreadPool()
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    companion object {
        private const val REQ_LOGIN = 1001
        private const val HOST = "appassets.androidplatform.net"
    }

    private fun isNight(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun applyBars(color: Int, dark: Boolean) {
        window.statusBarColor = color
        window.navigationBarColor = color
        webView.setBackgroundColor(color)
        val c = WindowCompat.getInsetsController(window, window.decorView)
        c.isAppearanceLightStatusBars = !dark
        c.isAppearanceLightNavigationBars = !dark
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)
        applyBars(getColor(R.color.bg), isNight())

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = false
        webView.settings.setSupportZoom(false)
        webView.addJavascriptInterface(Bridge(), "Native")
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == HOST) return false
                openExternal(request.url.toString())
                return true
            }
        }
        webView.loadUrl("https://$HOST/assets/index.html")
    }

    private fun openExternal(url: String) {
        if (!url.startsWith("http")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            Toast.makeText(this, "Tidak bisa membuka tautan", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        webView.evaluateJavascript("window.onSystemTheme&&window.onSystemTheme(${isNight()})", null)
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        webView.evaluateJavascript("window.__back?window.__back():false") { r ->
            if (r != "true") finish()
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_LOGIN && resultCode == RESULT_OK && data != null) {
            val cookie = data.getStringExtra("cookie") ?: ""
            val token = data.getStringExtra("token") ?: ""
            webView.evaluateJavascript(
                "window.onLoginResult&&window.onLoginResult(${JSONObject.quote(cookie)},${JSONObject.quote(token)})",
                null
            )
        }
    }

    override fun onDestroy() {
        calls.values.forEach { it.cancel() }
        pool.shutdownNow()
        super.onDestroy()
    }

    /** Kirim peristiwa jaringan ke JavaScript: window.__native(id, type, data). */
    private fun send(id: String, type: String, data: String) {
        val js = "window.__native(" + JSONObject.quote(id) + "," + JSONObject.quote(type) + "," + JSONObject.quote(data) + ")"
        runOnUiThread { if (!isDestroyed) webView.evaluateJavascript(js, null) }
    }

    private fun doFetch(id: String, reqJson: String) {
        try {
            val req = JSONObject(reqJson)
            val method = req.optString("method", "GET").uppercase()
            val maxBytes = req.optLong("maxBytes", 0L)
            val builder = Request.Builder().url(req.getString("url"))
            val headers = req.optJSONObject("headers")
            if (headers != null) {
                headers.keys().forEach { k -> builder.header(k, headers.getString(k)) }
            }
            val body = if (req.isNull("body")) null else req.getString("body")
            if (method == "GET" || method == "HEAD") {
                builder.method(method, null)
            } else {
                builder.method(method, (body ?: "").toRequestBody("application/json; charset=utf-8".toMediaType()))
            }
            val call = http.newCall(builder.build())
            calls[id] = call
            call.execute().use { resp ->
                val hdr = JSONObject()
                resp.headers.names().forEach { n -> hdr.put(n, resp.header(n) ?: "") }
                send(id, "status", JSONObject().put("status", resp.code).put("headers", hdr).toString())
                val stream = resp.body?.byteStream()
                if (stream != null) {
                    val buf = ByteArray(16 * 1024)
                    var total = 0L
                    while (true) {
                        val n = stream.read(buf)
                        if (n < 0) break
                        send(id, "chunk", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP))
                        total += n
                        if (maxBytes > 0 && total >= maxBytes) break
                    }
                }
            }
            send(id, "done", "")
        } catch (e: Exception) {
            send(id, "error", e.message ?: e.javaClass.simpleName)
        } finally {
            calls.remove(id)
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun fetch(id: String, reqJson: String) {
            pool.execute { doFetch(id, reqJson) }
        }

        @JavascriptInterface
        fun cancel(id: String) {
            calls.remove(id)?.cancel()
        }

        @JavascriptInterface
        fun isDark(): Boolean = isNight()

        @JavascriptInterface
        fun setBars(hex: String, dark: Boolean) {
            try {
                val color = Color.parseColor(hex)
                runOnUiThread { applyBars(color, dark) }
            } catch (e: Exception) {
                // abaikan warna tidak valid
            }
        }

        @JavascriptInterface
        fun copy(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("XavierStudio", text))
            }
        }

        @JavascriptInterface
        fun openLogin() {
            runOnUiThread {
                @Suppress("DEPRECATION")
                startActivityForResult(Intent(this@MainActivity, LoginActivity::class.java), REQ_LOGIN)
            }
        }

        @JavascriptInterface
        fun openUrl(url: String) {
            runOnUiThread { openExternal(url) }
        }
    }
}
