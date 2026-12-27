package app.dharana.android

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.TextView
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
import androidx.core.view.isVisible
import java.io.ByteArrayInputStream
import java.io.File
import java.io.OutputStream

/**
 * The whole app: one screen that shows the Dharana page of a server in a WebView
 * (Android's built-in browser view). There is no second copy of Dharana in here;
 * everything the user sees and does, signing in included, is the server's own page.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var loading: View
    private lateinit var loadingText: TextView
    private lateinit var setup: View
    private lateinit var problem: View
    private lateinit var addressField: EditText
    private lateinit var addressError: TextView

    // Small settings kept on the phone: the server address and the colour of the page's top bar.
    private val saved by lazy { getSharedPreferences("dharana", MODE_PRIVATE) }

    // The server the page comes from, such as "https://dharana.example.com". Empty until one is chosen.
    @Volatile
    private var server = ""

    // True once a page failed to load, so the "finished loading" call that follows does not show it.
    private var failed = false

    // True after the server was changed: the pages of the old server are dropped from Back.
    private var forgetHistory = false

    // When the page was asked for. A server that is asleep needs a while, so until PATIENCE has passed
    // a failed load is tried again quietly instead of being shown as a problem.
    private var askedAt = 0L
    private val later = Handler(Looper.getMainLooper())

    // The colour of the page's top bar, which the phone's own bars take on while the page shows.
    private var pageColour = Color.WHITE

    // The file the page is handing over piece by piece, and where it is being written.
    private var savingTo: OutputStream? = null
    private var savingUri: Uri? = null
    private var savingName = ""

    // The page's <input type="file"> waiting for the files the user picks.
    private var fileCallback: ValueCallback<Array<Uri>>? = null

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
        loading = findViewById(R.id.loading)
        loadingText = findViewById(R.id.loading_text)
        setup = findViewById(R.id.setup)
        problem = findViewById(R.id.problem)
        addressField = findViewById(R.id.address)
        addressError = findViewById(R.id.address_error)

        keepClearOfBarsAndKeyboard(findViewById(R.id.root))
        setUpPage()
        findViewById<View>(R.id.open).setOnClickListener { useTypedAddress() }
        addressField.setOnEditorActionListener { _, _, _ -> useTypedAddress(); true }
        findViewById<View>(R.id.try_again).setOnClickListener { tryAgain() }
        findViewById<View>(R.id.change_server).setOnClickListener { showSetup() }
        onBackPressedDispatcher.addCallback(this) { goBack() }

        pageColour = colourOf(saved.getString("bars", null) ?: "") ?: Color.WHITE
        server = saved.getString("server", null) ?: BuildConfig.DEFAULT_SERVER
        if (server.isEmpty()) {
            showSetup()
        } else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            openServer()
        } else {
            // Android closed the app in the background and is bringing it back: the page it was on loads again.
            startWaiting()
        }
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
        // Dharana's page is written in JavaScript and keeps zoom, pens and settings in local storage.
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        // The board has its own zoom, so the page as a whole must not zoom.
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        // The page never reads this phone's files by path; picked files come through the file picker.
        settings.allowFileAccess = false
        // Lets the server tell the app apart from a web browser.
        settings.userAgentString += " DharanaAndroid/${BuildConfig.VERSION_NAME}"
        web.addJavascriptInterface(FromPage(), "DharanaApp")
        web.webViewClient = PageEvents()
        web.webChromeClient = FileButton()
        web.setDownloadListener { url, agent, disposition, type, _ -> download(url, agent, disposition, type) }
    }

    /** What happens as pages load. Android calls these functions; the app never calls them itself. */
    private inner class PageEvents : WebViewClient() {
        // Before a link is followed. Only the chosen server is shown inside the app;
        // every other address goes to the phone's web browser (or mail app, and so on).
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || sameServer(server, request.url.toString())) return false
            openOutside(request.url)
            return true
        }

        // Before anything is fetched. Plain http is let through for the chosen server only.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val plain = request.url.scheme.equals("http", ignoreCase = true)
            if (!plain || sameServer(server, request.url.toString())) return null
            return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            failed = false
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (forgetHistory) view.clearHistory()
            forgetHistory = false
            // Only a page that was being waited for is brought to the front, never over another screen.
            if (failed || !loading.isVisible) return
            later.removeCallbacksAndMessages(null)
            show(web)
        }

        // No connection, or nothing answers at that address. A name that cannot be found (which is also what
        // a phone that is offline reports) or an address that makes no sense is a failure at once. Anything else
        // may be a server that is just starting: it refuses the connection, drops it or takes too long.
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val hopeless = error.errorCode in listOf(ERROR_HOST_LOOKUP, ERROR_BAD_URL, ERROR_UNSUPPORTED_SCHEME, ERROR_FAILED_SSL_HANDSHAKE)
            loadFailed(getString(R.string.problem_no_connection), !hopeless)
        }

        // The server answered, but with an error. 502, 503 and 504 are what a host sends while the server wakes up.
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame) return
            val starting = response.statusCode in listOf(502, 503, 504)
            loadFailed(getString(R.string.problem_server_error, response.statusCode), starting)
        }

        // The https certificate cannot be trusted: never go on.
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (sameServer(server, error.url)) showProblem(getString(R.string.problem_certificate))
        }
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
                pageColour = parsed
                saved.edit { putString("bars", colour) }
                if (web.isVisible) paintBars(pageColour)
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

    // Shows one of the four layers of the screen and hides the others.
    private fun show(layer: View) {
        for (each in listOf(web, loading, setup, problem)) each.isVisible = each === layer
        // The app's own screens are white. Only the page has a theme.
        paintBars(if (layer === web) pageColour else Color.WHITE)
    }

    // Shows the waiting screen. After a few seconds it says that the server may be starting,
    // and when nothing has come for a long time it gives up.
    private fun startWaiting() {
        askedAt = SystemClock.elapsedRealtime()
        later.removeCallbacksAndMessages(null)
        loadingText.text = ""
        show(loading)
        later.postDelayed({ loadingText.setText(R.string.starting) }, SAY_STARTING_AFTER)
        later.postDelayed({
            showProblem(getString(R.string.problem_no_connection))
            web.stopLoading()
        }, GIVE_UP_AFTER)
    }

    private fun openServer() {
        startWaiting()
        web.loadUrl(server)
    }

    private fun tryAgain() {
        startWaiting()
        web.reload()
    }

    // A load that failed. While the server may still be starting it is tried again every few seconds.
    private fun loadFailed(text: String, starting: Boolean) {
        failed = true
        val waited = SystemClock.elapsedRealtime() - askedAt
        if (!starting || !loading.isVisible || waited > PATIENCE) {
            showProblem(text)
            return
        }
        loadingText.setText(R.string.starting)
        later.postDelayed({ if (loading.isVisible) web.reload() }, TRY_EVERY)
    }

    private fun showProblem(text: String) {
        failed = true
        later.removeCallbacksAndMessages(null)
        findViewById<TextView>(R.id.problem_text).text = text
        findViewById<TextView>(R.id.problem_address).text = server
        show(problem)
    }

    private fun showSetup() {
        later.removeCallbacksAndMessages(null)
        addressField.setText(server)
        addressError.isVisible = false
        show(setup)
    }

    private fun useTypedAddress() {
        val checked = checkAddress(addressField.text.toString())
        if (checked.problem != null) {
            addressError.setText(
                when (checked.problem) {
                    Problem.EMPTY -> R.string.address_empty
                    Problem.NOT_AN_ADDRESS -> R.string.address_wrong
                    Problem.NEEDS_HTTPS -> R.string.address_needs_https
                }
            )
            addressError.isVisible = true
            return
        }
        server = checked.address
        saved.edit { putString("server", server) }
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(addressField.windowToken, 0)
        forgetHistory = true
        openServer()
    }

    // The Back button or gesture: back inside Dharana first, and only then out of the app.
    private fun goBack() {
        when {
            // The address screen: back to where "Change server" was pressed, or out of the app on first start.
            setup.isVisible && server.isEmpty() -> finish()
            setup.isVisible -> show(if (failed) problem else web)
            // The page gets Back first: it closes a menu, a dialog, the drawer or a sheet that is open (mobile.js).
            web.isVisible -> web.evaluateJavascript("window.dharanaBack ? window.dharanaBack() : false") { used ->
                if (used != "true") goBackAPage()
            }
            else -> finish()
        }
    }

    private fun goBackAPage() {
        if (web.canGoBack()) web.goBack() else askBeforeLeaving()
    }

    // At the first page, Back asks before closing. This is also where the page is loaded again
    // and where the server can be changed.
    private fun askBeforeLeaving() {
        val choices = arrayOf(getString(R.string.reload), getString(R.string.change_server))
        AlertDialog.Builder(this)
            .setTitle(R.string.leave_question)
            .setItems(choices) { _, which -> if (which == 0) tryAgain() else showSetup() }
            .setPositiveButton(R.string.leave_close) { _, _ -> finish() }
            .setNegativeButton(R.string.leave_stay, null)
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
        // The server knows who is signed in by the page's cookies, so the download must carry them too.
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

    // Writes the sign-in cookies to storage now, so they survive if the app is closed while in the background.
    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        later.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private companion object {
        // Times in milliseconds: when the waiting screen says the server is starting, how often a failed load
        // is tried again, how long that goes on, and when a load that never answers is given up.
        const val SAY_STARTING_AFTER = 4_000L
        const val TRY_EVERY = 3_000L
        const val PATIENCE = 45_000L
        const val GIVE_UP_AFTER = 75_000L
    }
}
