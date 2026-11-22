package dk.godemedier.godetekster

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayOutputStream
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Android 15+ tegner appen under statuslinjen og tastaturet, og adjustResize virker ikke
    // længere. Uden polstring skjuler tastaturet de nederste linjer, man skriver i (14/10).
    val root = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  // »Del« i listen (16/10): Androids eget delingsark. WebView har ikke navigator.share. Fladen
  // indlæser kun appens egne filer (CSP uden fjernscripts), og broen kan kun åbne arket med tekst,
  // som brugeren selv vælger at sende videre.
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(ShareBridge(this), "GodeTeksterDeling")
    webView.addJavascriptInterface(word, "GodeTeksterWord")
    word.webView = webView
  }

  // Word-filer (22/11): »Åbn med« og »Del« fra en anden app. Ved en kold start ligger filen i
  // intentet, før fladen findes, og fladen henter den selv, når den er klar.
  private val word = WordBridge(this)

  override fun onPostCreate(savedInstanceState: Bundle?) {
    super.onPostCreate(savedInstanceState)
    // Kun første gang: et genskabt vindue har det gamle intent med igen.
    if (savedInstanceState == null) word.receive(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    word.receive(intent)
  }

  // wry lægger WebView'et ind med setContentView. Rammen omkring kan rette markeringsmenuen,
  // før den vises.
  override fun setContentView(view: View?) {
    if (view == null) return super.setContentView(view)
    val frame = MenuFilterFrame(this)
    frame.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    super.setContentView(frame)
  }
}

// Markeringsmenuen skal kun have Androids egne punkter. Select to Speak lægger »Oplæsning« ind
// som tekstbehandler (15/10). Punktet skjules hver gang menuen bygges, også når markeringen ændres.
private class MenuFilterFrame(context: Context) : FrameLayout(context) {
  override fun startActionModeForChild(originalView: View, callback: ActionMode.Callback, type: Int): ActionMode? =
    super.startActionModeForChild(originalView, Filtered(callback), type)

  private class Filtered(private val inner: ActionMode.Callback) : ActionMode.Callback2() {
    override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean =
      inner.onCreateActionMode(mode, menu).also { hide(menu) }

    override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean =
      inner.onPrepareActionMode(mode, menu).also { hide(menu) }

    override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean = inner.onActionItemClicked(mode, item)

    override fun onDestroyActionMode(mode: ActionMode) = inner.onDestroyActionMode(mode)

    override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
      if (inner is ActionMode.Callback2) inner.onGetContentRect(mode, view, outRect) else super.onGetContentRect(mode, view, outRect)
    }

    private fun hide(menu: Menu) {
      for (i in 0 until menu.size()) {
        val item = menu.getItem(i)
        val intent = item.intent ?: continue
        if (intent.action == Intent.ACTION_PROCESS_TEXT && intent.component?.packageName == READ_ALOUD) item.isVisible = false
      }
    }
  }
}

private const val READ_ALOUD = "com.google.android.marvin.talkback"

private const val DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

/** Word-filer ind i appen (22/11). Kun en fil, Android har givet appen lov til at læse: fra et
 *  intent (»Åbn med«, »Del«) eller fra filvælgeren. Fladen får hver fil én gang som base64. */
private class WordBridge(private val activity: WryActivity) {
  @Volatile private var pending: Uri? = null
  var webView: WebView? = null

  fun receive(intent: Intent?) {
    val uri = uriOf(intent ?: return) ?: return
    pending = uri
    notifyPage()
  }

  private fun uriOf(intent: Intent): Uri? {
    val uri = when (intent.action) {
      Intent.ACTION_VIEW -> intent.data
      Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
      else -> null
    } ?: return null
    // Markdown-filer har deres eget filter i manifestet. Her kun Word.
    val type = intent.type ?: activity.contentResolver.getType(uri)
    return if (type == DOCX || nameOf(uri).lowercase().endsWith(".docx")) uri else null
  }

  private fun notifyPage() {
    activity.runOnUiThread {
      webView?.evaluateJavascript("window.dispatchEvent(new Event('gt-word'))", null)
    }
  }

  private fun nameOf(uri: Uri): String =
    runCatching {
      activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: ""

  /** Filen som JSON: {"navn","data"}, {"fejl":"stor"|"laes"} eller "" uden fil. Kører på WebView'ets
   *  egen tråd, ikke UI-tråden, så læsningen ikke fryser skærmen. */
  @JavascriptInterface
  fun hent(): String {
    val uri = pending ?: return ""
    pending = null
    val json = JSONObject()
    try {
      val bytes = activity.contentResolver.openInputStream(uri)?.use { input ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
          val n = input.read(buf)
          if (n < 0) break
          total += n
          if (total > MAX_WORD_BYTES) return json.put("fejl", "stor").toString()
          out.write(buf, 0, n)
        }
        out.toByteArray()
      } ?: return json.put("fejl", "laes").toString()
      json.put("navn", nameOf(uri))
      json.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
    } catch (e: Exception) {
      return JSONObject().put("fejl", "laes").toString()
    }
    return json.toString()
  }

  /** Androids egen filvælger, kun Word-filer. */
  @JavascriptInterface
  fun vaelg() {
    activity.runOnUiThread {
      val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = DOCX
      }
      activity.launchActivityForResult(pick) { result ->
        val uri = result?.takeIf { it.resultCode == Activity.RESULT_OK }?.data?.data ?: return@launchActivityForResult
        pending = uri
        notifyPage()
      }
    }
  }
}

/** Lavere end pc'ens 50 MB, fordi filen går gennem broen som base64 (en tredjedel større). */
private const val MAX_WORD_BYTES = 25L * 1024 * 1024

private class ShareBridge(private val activity: Activity) {
  @JavascriptInterface
  fun del(title: String, text: String) {
    activity.runOnUiThread {
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, title)
        putExtra(Intent.EXTRA_TEXT, text)
      }
      activity.startActivity(Intent.createChooser(send, null))
    }
  }
}
