package com.example

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.example.ui.theme.MyApplicationTheme

class MainActivity : ComponentActivity() {

  companion object {
    private const val STUDYNOW_URL =
      "https://ais-pre-x2npe2okdvuzzdztzj5b5k-78956516011.asia-southeast1.run.app/?app=android"
  }

  private var webView: WebView? = null
  private var filePathCallback: ValueCallback<Array<Uri>>? = null

  private val filePickerLauncher =
    registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      filePathCallback?.onReceiveValue(uris.toTypedArray())
      filePathCallback = null
    }

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val wv = webView
          if (wv != null && wv.canGoBack()) {
            wv.goBack()
          } else {
            finish()
          }
        }
      },
    )

    setContent {
      MyApplicationTheme {
        Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
          AndroidView(
            modifier = Modifier.fillMaxSize().padding(innerPadding),
            factory = { context ->
              WebView(context).apply {
                webView = this
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.databaseEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                settings.loadsImagesAutomatically = true
                settings.useWideViewPort = true
                settings.loadWithOverviewMode = true

                setDownloadListener { url, userAgent, _, mimeType, _ ->
                  try {
                    val uri = Uri.parse(url)
                    if (uri.scheme == "https") {
                      val fileName =
                        uri.lastPathSegment?.takeIf { it.isNotBlank() } ?: "studynow-note.pdf"
                      val request =
                        DownloadManager.Request(uri).apply {
                          setMimeType(mimeType ?: "application/pdf")
                          addRequestHeader("User-Agent", userAgent)
                          setTitle(fileName)
                          setDescription("Downloading StudyNow PDF...")
                          setNotificationVisibility(
                            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                          )
                          setDestinationInExternalPublicDir(
                            Environment.DIRECTORY_DOWNLOADS,
                            fileName,
                          )
                        }
                      val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                      dm.enqueue(request)
                      Toast.makeText(context, "Downloading $fileName", Toast.LENGTH_SHORT).show()
                    }
                  } catch (_: Exception) {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    startActivity(intent)
                  }
                }

                webChromeClient =
                  object : WebChromeClient() {
                    override fun onShowFileChooser(
                      webView: WebView?,
                      filePathCallback: ValueCallback<Array<Uri>>?,
                      fileChooserParams: FileChooserParams?,
                    ): Boolean {
                      this@MainActivity.filePathCallback?.onReceiveValue(null)
                      this@MainActivity.filePathCallback = filePathCallback
                      val acceptTypes =
                        fileChooserParams?.acceptTypes?.filter { it.isNotBlank() }?.toTypedArray()
                          ?: arrayOf("application/pdf")
                      filePickerLauncher.launch(acceptTypes)
                      return true
                    }
                  }

                webViewClient =
                  object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                      view: WebView?,
                      request: WebResourceRequest?,
                    ): Boolean {
                      val url = request?.url ?: return false
                      if (url.scheme != "https") return true
                      val host = url.host ?: ""
                      if (host.endsWith(".run.app") || host.contains("accounts.google.com")) {
                        return false
                      }
                      startActivity(Intent(Intent.ACTION_VIEW, url))
                      return true
                    }
                  }

                loadUrl(STUDYNOW_URL)
              }
            },
          )
        }
      }
    }
  }
}
