package app.dharana.android

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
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
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import java.io.ByteArrayInputStream

/**
 * The whole app: one screen that shows the Dharana page of a server in a WebView
 * (Android's built-in browser view). There is no second copy of Dharana in here;
 * everything the user sees and does, signing in included, is the server's own page.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var loading: View
    private lateinit var setup: View
    private lateinit var problem: View
    private lateinit var addressField: EditText
    private lateinit var addressError: TextView

    // Small settings kept on the phone. Only the server address is stored.
    private val saved by lazy { getSharedPreferences("dharana", MODE_PRIVATE) }

    // The server the page comes from, such as "https://dharana.example.com". Empty until one is chosen.
    @Volatile
    private var server = ""

    // True once a page failed to load, so the "finished loading" call that follows does not show it.
    private var failed = false

    // True after the server was changed: the pages of the old server are dropped from Back.
    private var forgetHistory = false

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
        // Dark clock and icons in the status bar, on the white of the page.
        val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK)
        enableEdgeToEdge(bars, bars)
        setContentView(R.layout.activity_main)
        web = findViewById(R.id.web)
        loading = findViewById(R.id.loading)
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

        server = saved.getString("server", null) ?: BuildConfig.DEFAULT_SERVER
        if (server.isEmpty()) {
            showSetup()
        } else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            openServer()
        } else {
            // Android closed the app in the background and is bringing it back: the page it was on loads again.
            show(loading)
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
            if (!failed && loading.isVisible) show(web)
        }

        // No connection, or nothing answers at that address.
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showProblem(getString(R.string.problem_no_connection))
        }

        // The server answered, but with an error such as 502 (a server that is starting or broken).
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) showProblem(getString(R.string.problem_server_error, response.statusCode))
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

    // Shows one of the four layers of the screen and hides the others.
    private fun show(layer: View) {
        for (each in listOf(web, loading, setup, problem)) each.isVisible = each === layer
    }

    private fun openServer() {
        show(loading)
        web.loadUrl(server)
    }

    private fun tryAgain() {
        show(loading)
        web.reload()
    }

    private fun showProblem(text: String) {
        failed = true
        findViewById<TextView>(R.id.problem_text).text = text
        findViewById<TextView>(R.id.problem_address).text = server
        show(problem)
    }

    private fun showSetup() {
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
            web.isVisible && web.canGoBack() -> web.goBack()
            web.isVisible -> askBeforeLeaving()
            else -> finish()
        }
    }

    // At the first page, Back asks before closing. This is also where the server can be changed.
    private fun askBeforeLeaving() {
        AlertDialog.Builder(this)
            .setMessage(R.string.leave_question)
            .setPositiveButton(R.string.leave_close) { _, _ -> finish() }
            .setNegativeButton(R.string.leave_stay, null)
            .setNeutralButton(R.string.change_server) { _, _ -> showSetup() }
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
        val name = URLUtil.guessFileName(url, disposition, type)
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
}
