package app.dharana.android

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.edit
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.toColorInt
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayInputStream
import java.io.File
import java.io.OutputStream

/**
 * The whole app: one screen that shows Dharana in a WebView (Android's built-in browser view).
 * The pages are inside the app (the repository's "static" folder, copied in when the app is built),
 * so it opens without a connection. Local nodes are kept by the page itself in the phone's storage
 * (static/js/device.js), and shared spaces are reached on their server, as in the desktop app.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView

    // Small settings kept on the phone. Only the colour of the page's top bar is stored.
    private val saved by lazy { getSharedPreferences("dharana", MODE_PRIVATE) }

    // The page's <input type="file"> waiting for the files the user picks.
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    // The file the page is handing over piece by piece, and where it is being written.
    private var savingTo: OutputStream? = null
    private var savingUri: Uri? = null
    private var savingName = ""

    // Opens Android's file picker and hands what was picked to the page.
    private val filePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val picked = mutableListOf<Uri>()
        val data = result.data
        if (result.resultCode == RESULT_OK && data != null) {
            val several = data.clipData
            if (several != null) {
                for (index in 0 until several.itemCount) picked.add(several.getItemAt(index).uri)
            } else {
                data.data?.let { picked.add(it) }
            }
        }
        // The page must always get an answer, or its file button stops working. null means "nothing picked".
        fileCallback?.onReceiveValue(if (picked.isEmpty()) null else picked.toTypedArray())
        fileCallback = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The bars are see-through, so they show the colour painted behind them (see paintBars).
        val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK)
        enableEdgeToEdge(bars, bars)
        setContentView(R.layout.activity_main)
        web = findViewById(R.id.web)
        keepClearOfBarsAndKeyboard(findViewById(R.id.root))
        setUpPage()
        onBackPressedDispatcher.addCallback(this) { goBack() }
        paintBars(colourOf(saved.getString("bars", null) ?: "") ?: Color.WHITE)
        // After Android closed the app in the background, the page it was on comes back. Otherwise the first page.
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(HOME)
    }

    // Android draws an app behind the status bar, the navigation bar and the keyboard.
    // Padding the screen by their sizes keeps the page clear of them, and makes it shorter
    // while the keyboard is up, so the field being typed in stays in view.
    private fun keepClearOfBarsAndKeyboard(root: View) {
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val types = WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
            val edge = insets.getInsets(types)
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUpPage() {
        val settings = web.settings
        // Dharana's page is written in JavaScript and keeps nodes, zoom, pens and settings in the phone's storage.
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        // The board has its own zoom, so the page as a whole must not zoom.
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        // The page never reads this phone's files by path; picked files come through the file picker.
        settings.allowFileAccess = false
        // The page has an https address, and a PC sharing over Wi-Fi is reached by plain http, which a browser
        // would refuse to mix. It is let through here, and PageEvents then stops every plain http address
        // that is not on a private network.
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        // Lets a server tell the app apart from a web browser.
        settings.userAgentString += " DharanaAndroid/${BuildConfig.VERSION_NAME}"
        web.addJavascriptInterface(FromPage(), "DharanaApp")
        web.webViewClient = PageEvents()
        web.webChromeClient = FileButton()
        web.setDownloadListener { url, agent, disposition, type, _ -> download(url, agent, disposition, type) }
    }

    /** What happens as pages load. Android calls these functions; the app never calls them itself. */
    private inner class PageEvents : WebViewClient() {
        // Before a link is followed. Only the app's own pages are shown inside the app;
        // every other address goes to the phone's web browser (or mail app, and so on).
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || isOwnPage(request.url.toString())) return false
            openOutside(request.url)
            return true
        }

        // Before anything is fetched. The app's own address is answered from inside the app.
        // Of everything else, plain http is let through for a private address only.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (isOwnPage(url.toString())) return ownFile(url.path)
            return if (mayFetch(url.scheme, url.host)) null else nothing(403, "Not allowed")
        }
    }

    // One of the app's own files (a page, a style sheet, a script), read out of the app.
    private fun ownFile(path: String?): WebResourceResponse {
        val name = assetFor(path) ?: return nothing(404, "Not found")
        val type = contentTypeOf(name)
        return try {
            val text = type.startsWith("text/") || type == "application/json"
            // Never kept by the WebView: after an update of the app the new pages must show at once.
            val headers = mapOf("Cache-Control" to "no-store")
            WebResourceResponse(type, if (text) "utf-8" else null, 200, "OK", headers, assets.open(name))
        } catch (error: Exception) {
            nothing(404, "Not found")
        }
    }

    private fun nothing(status: Int, reason: String): WebResourceResponse {
        return WebResourceResponse("text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /** Called by Android when the page's <input type="file"> is pressed. */
    private inner class FileButton : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val intent = params.createIntent()
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            try {
                filePicker.launch(intent)
            } catch (error: ActivityNotFoundException) {
                fileCallback = null
                say(getString(R.string.no_file_picker))
                return false
            }
            return true
        }
    }

    /** What the page can ask of the app, as window.DharanaApp. Android calls these from a thread of its own. */
    private inner class FromPage {
        // The colour of the page's top bar, such as "#26282c", whenever the theme changes.
        @JavascriptInterface
        fun setBarColour(colour: String) {
            val parsed = colourOf(colour) ?: return
            runOnUiThread {
                saved.edit { putString("bars", colour) }
                paintBars(parsed)
            }
        }

        // A file made on the page comes in three steps: its name, its bytes in pieces (as base64), and the end.
        @JavascriptInterface
        fun startFile(name: String) = runOnUiThread { startSaving(name) }

        @JavascriptInterface
        fun addToFile(piece: String) = runOnUiThread { addToSaving(piece) }

        @JavascriptInterface
        fun finishFile() = runOnUiThread { finishSaving() }
    }

    // "#rrggbb" as a colour, or null for anything else.
    private fun colourOf(text: String): Int? {
        return if (Regex("#[0-9a-fA-F]{6}").matches(text)) text.toColorInt() else null
    }

    // Paints what shows behind the phone's status and navigation bars, and makes their icons light on a dark colour.
    private fun paintBars(colour: Int) {
        findViewById<View>(R.id.root).setBackgroundColor(colour)
        val light = ColorUtils.calculateLuminance(colour) > 0.5
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.isAppearanceLightStatusBars = light
        bars.isAppearanceLightNavigationBars = light
    }

    // The Back button or gesture. The page gets it first: it closes a menu, a dialog, the drawer or a sheet
    // that is open (static/js/mobile.js). Otherwise it goes back a page, and at the first page it asks.
    private fun goBack() {
        web.evaluateJavascript("window.dharanaBack ? window.dharanaBack() : false") { used ->
            when {
                used == "true" -> Unit
                web.canGoBack() -> web.goBack()
                else -> askBeforeLeaving()
            }
        }
    }

    // At the first page, Back asks before closing. This is also where the page can be loaded again.
    private fun askBeforeLeaving() {
        AlertDialog.Builder(this)
            .setMessage(R.string.leave_question)
            .setPositiveButton(R.string.leave_close) { _, _ -> finish() }
            .setNegativeButton(R.string.leave_stay, null)
            .setNeutralButton(R.string.reload) { _, _ -> web.reload() }
            .show()
    }

    private fun openOutside(address: Uri) {
        try {
            // NEW_TASK: the browser opens as its own app, not as a page on top of Dharana.
            startActivity(Intent(Intent.ACTION_VIEW, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (error: ActivityNotFoundException) {
            say(getString(R.string.no_app_for_link))
        }
    }

    // Hands a download to Android's download manager, which shows it in the notifications.
    private fun download(url: String, agent: String, disposition: String, type: String) {
        if (!URLUtil.isNetworkUrl(url)) {
            say(getString(R.string.download_not_possible))
            return
        }
        // The server's own name for the file, when it sends one. Otherwise Android guesses one from the address.
        val name = safeFileName(fileNameFrom(disposition) ?: URLUtil.guessFileName(url, disposition, type))
        val request = DownloadManager.Request(url.toUri())
        request.setTitle(name)
        request.setMimeType(type)
        request.addRequestHeader("User-Agent", agent)
        CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        // Before Android 10 the shared Downloads folder needs a permission, so the app's own folder is used there.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        } else {
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
        }
        getSystemService(DownloadManager::class.java).enqueue(request)
        say(getString(R.string.download_started, name))
    }

    // Opens a new file in the phone's Downloads folder for what the page hands over.
    private fun startSaving(name: String) {
        dropSaving()
        savingName = safeFileName(name)
        try {
            savingTo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val ending = savingName.substringAfterLast('.', "").lowercase()
                val facts = ContentValues()
                facts.put(MediaStore.Downloads.DISPLAY_NAME, savingName)
                facts.put(MediaStore.Downloads.MIME_TYPE, MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending) ?: "application/octet-stream")
                // Pending: other apps do not see the file until it is whole.
                facts.put(MediaStore.Downloads.IS_PENDING, 1)
                savingUri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, facts)
                savingUri?.let { contentResolver.openOutputStream(it) }
            } else {
                // Before Android 10 the shared Downloads folder needs a permission, so the app's own folder is used there.
                File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), savingName).outputStream()
            }
        } catch (error: Exception) {
            savingTo = null
        }
        if (savingTo == null) dropSaving(getString(R.string.download_failed, savingName))
    }

    private fun addToSaving(piece: String) {
        try {
            savingTo?.write(Base64.decode(piece, Base64.DEFAULT))
        } catch (error: Exception) {
            dropSaving(getString(R.string.download_failed, savingName))
        }
    }

    private fun finishSaving() {
        val stream = savingTo ?: return
        try {
            stream.close()
            val uri = savingUri
            if (uri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val facts = ContentValues()
                facts.put(MediaStore.Downloads.IS_PENDING, 0)
                contentResolver.update(uri, facts, null, null)
            }
            say(getString(R.string.download_saved, savingName))
        } catch (error: Exception) {
            dropSaving(getString(R.string.download_failed, savingName))
        }
        savingTo = null
        savingUri = null
    }

    // Gives up the file that was being saved and removes what was written of it.
    private fun dropSaving(message: String? = null) {
        try {
            savingTo?.close()
            savingUri?.let { contentResolver.delete(it, null, null) }
        } catch (error: Exception) {
            // Nothing more can be done about a half-written file here.
        }
        savingTo = null
        savingUri = null
        if (message != null) say(message)
    }

    private fun say(text: String) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show()
    }

    // If Android closes the app in the background, this remembers which page it was on.
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }
}
