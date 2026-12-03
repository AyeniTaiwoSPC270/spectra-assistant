package ng.spectra.app.ui.computer

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

/**
 * Her screen, in a window. JavaScript is on because the viewer needs it, and nothing else is: no file or
 * content access, and the page may not take the window anywhere but the host it was opened on. The caller
 * has already checked the address with [ViewerAddress].
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ViewerWebView(url: String, modifier: Modifier = Modifier) {
    val host = ViewerAddress.hostOf(url)
    AndroidView(
        modifier = modifier,
        factory = { context ->
            WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = request.url.host != host
                }
                loadUrl(url)
            }
        },
        onRelease = { it.destroy() },
    )
}
