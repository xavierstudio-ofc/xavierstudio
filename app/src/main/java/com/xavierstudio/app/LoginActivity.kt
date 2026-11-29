package com.xavierstudio.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Halaman login resmi chat.z.ai di WebView. Pengguna masuk sendiri (termasuk
 * verifikasi bila diminta situs); setelah menekan "Selesai", cookie sesi dan
 * token dikirim kembali ke aplikasi dan hanya disimpan di perangkat ini.
 */
class LoginActivity : Activity() {

    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = resources.displayMetrics.density
        fun px(v: Int) = (v * dp).toInt()

        val title = TextView(this).apply {
            text = "Masuk ke Z.ai"
            textSize = 17f
            setTextColor(getColor(R.color.fg))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val cancel = Button(this).apply {
            text = "Batal"
            setOnClickListener { setResult(RESULT_CANCELED); finish() }
        }
        val done = Button(this).apply {
            text = "Selesai"
            setOnClickListener { finishLogin() }
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(12), px(6), px(12), px(6))
            addView(title)
            addView(cancel)
            addView(done)
        }

        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        web.webViewClient = WebViewClient()
        web.loadUrl("https://chat.z.ai/auth")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(getColor(R.color.bg))
            addView(bar)
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        setContentView(root)
    }

    private fun finishLogin() {
        val cm = CookieManager.getInstance()
        cm.flush()
        val cookie = cm.getCookie("https://chat.z.ai") ?: ""
        web.evaluateJavascript("(function(){try{return localStorage.getItem('token')||''}catch(e){return ''}})()") { r ->
            var token = (r ?: "").trim('"')
            if (token == "null") token = ""
            setResult(RESULT_OK, Intent().putExtra("cookie", cookie).putExtra("token", token))
            finish()
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else {
            setResult(RESULT_CANCELED)
            finish()
        }
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }
}
