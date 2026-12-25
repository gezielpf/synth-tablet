package br.gezielpf.synthtablet

import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * O painel e o mesmo da versao para navegador (HTML), aberto aqui dentro; o som, o teclado e
 * os arquivos ficam com o lado nativo.
 */
class MainActivity : Activity(), Teclado.Ouvinte {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var web: WebView
    private lateinit var teclado: Teclado
    private lateinit var bib: Biblioteca
    private val carregador = Executors.newSingleThreadExecutor()
    private val importador = Executors.newSingleThreadExecutor()
    private var inicio = ""
    private var gravacao: Pair<Uri?, ParcelFileDescriptor>? = null
    private var nomeGravacao = ""

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        telaCheia()
        // em celulares Samsung a saida exclusiva pode abrir e ficar muda: comeca no compartilhado
        Motor.preferirCompartilhado(Build.MANUFACTURER.equals("samsung", ignoreCase = true))
        inicio = Motor.iniciar()
        bib = Biblioteca(this)
        teclado = Teclado(this, ui, this)

        val carregadorWeb = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web = WebView(this)
        web.setBackgroundColor(0xFF16191D.toInt())
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.isHapticFeedbackEnabled = false
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                carregadorWeb.shouldInterceptRequest(req.url)
        }
        web.addJavascriptInterface(Ponte(), "Nativo")
        setContentView(web)
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
        teclado.ligar()
    }

    private fun telaCheia() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) telaCheia() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { js("window.nativoVoltar && window.nativoVoltar()") }   // so fecha janelas: nao sai sem querer

    override fun onDestroy() { pararGravacao(); teclado.desligarDaw(); super.onDestroy() }

    // ------------------------------------------------------------ gravacao (WAV na pasta Musica/Synth Tablet)
    @Synchronized private fun comecarGravacao(): JSONObject {
        if (gravacao != null) return JSONObject().put("ok", true).put("nome", nomeGravacao)
        val nome = "gravacao-" + SimpleDateFormat("yyyy-MM-dd-HH'h'mm'm'ss's'", Locale.US).format(Date()) + ".wav"
        try {
            val (uri, pfd) = if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Audio.Media.DISPLAY_NAME, nome)
                    put(MediaStore.Audio.Media.MIME_TYPE, "audio/wav")
                    put(MediaStore.Audio.Media.RELATIVE_PATH, "Music/Synth Tablet")
                    put(MediaStore.Audio.Media.IS_PENDING, 1)
                }
                val u = contentResolver.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v)
                    ?: throw Exception("o Android não criou o arquivo")
                u to (contentResolver.openFileDescriptor(u, "rw") ?: throw Exception("não abriu o arquivo"))
            } else {
                val dir = File(getExternalFilesDir(android.os.Environment.DIRECTORY_MUSIC), "").apply { mkdirs() }
                null to ParcelFileDescriptor.open(File(dir, nome), ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_READ_WRITE)
            }
            if (!Motor.gravarIniciar(pfd.fd)) { pfd.close(); uri?.let { contentResolver.delete(it, null, null) }; throw Exception("o motor não começou") }
            gravacao = uri to pfd
            nomeGravacao = nome
            return JSONObject().put("ok", true).put("nome", nome)
        } catch (e: Exception) {
            return JSONObject().put("ok", false).put("erro", e.message ?: "erro")
        }
    }

    @Synchronized private fun pararGravacao(): JSONObject {
        val g = gravacao ?: return JSONObject().put("ok", false)
        val seg = Motor.gravarParar()
        runCatching { g.second.close() }
        g.first?.let { u ->
            if (seg < 0.5) runCatching { contentResolver.delete(u, null, null) }
            else runCatching { contentResolver.update(u, ContentValues().apply { put(MediaStore.Audio.Media.IS_PENDING, 0) }, null, null) }
        }
        gravacao = null
        return JSONObject().put("ok", true).put("segundos", seg).put("nome", nomeGravacao)
            .put("pasta", if (Build.VERSION.SDK_INT >= 29) "Música/Synth Tablet" else "pasta do app")
    }

    // ------------------------------------------------------------ para o painel
    private fun js(codigo: String) { ui.post { if (::web.isInitialized) web.evaluateJavascript(codigo, null) } }
    private fun evento(o: JSONObject) = js("window.nativoEvento && window.nativoEvento(${o})")

    override fun daw(st: Int, d1: Int, d2: Int) = js("window.nativoDaw && window.nativoDaw($st,$d1,$d2)")
    override fun teclas(apertadas: List<Int>) = js("window.nativoTeclas && window.nativoTeclas(${JSONArray(apertadas)})")
    override fun ponto(k: Int) = js("window.nativoPonto && window.nativoPonto($k)")
    override fun mudou(ligouDaw: Boolean) = js("window.nativoTeclado && window.nativoTeclado($ligouDaw)")

    // ------------------------------------------------------------ escolher arquivos
    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK || data == null) { evento(JSONObject().put("tipo", "biblioteca").put("novos", 0)); return }
        val progresso = { t: String -> evento(JSONObject().put("tipo", "progresso").put("texto", t)) }
        if (requestCode == 1) {
            val uris = mutableListOf<Uri>()
            data.clipData?.let { c -> for (i in 0 until c.itemCount) uris.add(c.getItemAt(i).uri) }
            if (uris.isEmpty()) data.data?.let { uris.add(it) }
            importador.execute {
                val n = runCatching { bib.adicionarArquivos(uris, progresso) }.getOrDefault(0)
                evento(JSONObject().put("tipo", "biblioteca").put("novos", n))
            }
        } else if (requestCode == 2) {
            val arvore = data.data ?: return
            importador.execute {
                val n = runCatching { bib.adicionarPasta(arvore, progresso) }.getOrElse { progresso("Não li a pasta: ${it.message}"); 0 }
                evento(JSONObject().put("tipo", "biblioteca").put("novos", n))
            }
        }
    }

    /** O que o painel (JavaScript) pode chamar. Roda numa linha propria do WebView. */
    inner class Ponte {
        @JavascriptInterface fun iniciar(): String = inicio
        @JavascriptInterface fun versao(): String = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "?"
        @JavascriptInterface fun info(): String = Motor.info()
        @JavascriptInterface fun nota(ch: Int, k: Int, v: Int) = Motor.nota(ch, k, v)
        @JavascriptInterface fun vol(ch: Int, v: Int) = Motor.vol(ch, v)
        @JavascriptInterface fun volPendente(ch: Int, v: Int) = Motor.volPendente(ch, v)
        @JavascriptInterface fun param(q: Int, v: Int) = Motor.param(q, v)
        @JavascriptInterface fun geral(v: Int) = Motor.geral(v)
        @JavascriptInterface fun metro(on: Boolean, bpm: Float) = Motor.metro(on, bpm)
        @JavascriptInterface fun silencio() = Motor.silencio()
        @JavascriptInterface fun tudoOff(ch: Int) = Motor.tudoOff(ch)
        @JavascriptInterface fun programa(ch: Int, sf: Int, banco: Int, prog: Int): Int = Motor.programa(ch, sf, banco, prog)
        @JavascriptInterface fun descarregar(sf: Int) = Motor.descarregarSf(sf)
        @JavascriptInterface fun rota(on: String, mao: String, tec: String, divisao: Boolean, ponto: Int, pedalModo: Int) {
            val a = on.split(",").map { it.trim().toIntOrNull() ?: 0 }.toIntArray()
            val b = mao.split(",").map { it.trim().toIntOrNull() ?: 0 }.toIntArray()
            val t = tec.split(",").map { it.trim().toIntOrNull() ?: 2 }.toIntArray()
            if (a.size >= 16 && b.size >= 16 && t.size >= 16) Motor.rota(a, b, t, divisao, ponto, pedalModo)
        }
        @JavascriptInterface fun esperarPonto(on: Boolean) = Motor.esperarPonto(on)
        // teclado na tela: mesmo caminho das teclas do controlador
        @JavascriptInterface fun tecla(st: Int, d1: Int, d2: Int): Int = Motor.teclas(st, d1, d2, 0)
        @JavascriptInterface fun testar(k: Int) {
            Motor.teclas(0x90, k, 100, 0)
            ui.postDelayed({ Motor.teclas(0x80, k, 0, 0) }, 600)
        }
        @JavascriptInterface fun aba(nome: String) { teclado.aba = nome }
        @JavascriptInterface fun polifonia(n: Int) = Motor.polifonia(n)
        @JavascriptInterface fun qualidade(m: Int) = Motor.qualidade(m)
        @JavascriptInterface fun modoReverb(m: Int) = Motor.modoReverb(m)
        @JavascriptInterface fun nucleos(on: Boolean) = Motor.nucleosRapidos(on)
        @JavascriptInterface fun automatico(on: Boolean) = Motor.automatico(on)
        @JavascriptInterface fun buffer(n: Int) = Motor.buffer(n)
        @JavascriptInterface fun zerar() = Motor.zerar()
        @JavascriptInterface fun saida(m: Int) = Motor.saida(m)
        @JavascriptInterface fun bip() = Motor.bip()
        // mensagens para o teclado (luzes e visor): "90 60 03;f0 ... f7"
        @JavascriptInterface fun midi(hex: String) {
            for (m in hex.split(";")) {
                val b = m.trim().split(" ").filter { it.isNotEmpty() }.map { it.toInt(16).toByte() }.toByteArray()
                if (b.isNotEmpty()) teclado.enviar(b)
            }
        }
        @JavascriptInterface fun teclado(): String = JSONObject().put("conectado", teclado.conectado)
            .put("quantos", teclado.quantos).put("extra", teclado.nomeExtra)
            .put("daw", teclado.respostaDaw).put("descricao", teclado.descricao()).toString()
        @JavascriptInterface fun procurarTeclado() { ui.post { teclado.procurarDeNovo() } }
        @JavascriptInterface fun biblioteca(): String = bib.json()
        @JavascriptInterface fun escolherArquivos() {
            ui.post {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                }
                @Suppress("DEPRECATION") startActivityForResult(i, 1)
            }
        }
        @JavascriptInterface fun escolherPasta() {
            ui.post {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                }
                @Suppress("DEPRECATION") startActivityForResult(i, 2)
            }
        }
        @JavascriptInterface fun apagar(id: Int) { importador.execute { bib.apagar(id); evento(JSONObject().put("tipo", "biblioteca").put("novos", 0)) } }
        @JavascriptInterface fun carregar(req: Int, id: Int) {
            carregador.execute {
                val t0 = System.currentTimeMillis()
                val (sf, erro) = runCatching { bib.carregar(id) }.getOrElse { -1 to (it.message ?: "erro") }
                evento(JSONObject().put("tipo", "carregado").put("req", req).put("sf", sf).put("erro", erro ?: JSONObject.NULL)
                    .put("ms", System.currentTimeMillis() - t0))
            }
        }
        @JavascriptInterface fun gravar(): String = comecarGravacao().toString()
        @JavascriptInterface fun pararGravar(): String = pararGravacao().toString()
        @JavascriptInterface fun memoria(): String {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
            return JSONObject().put("total", mi.totalMem / 1048576).put("livre", mi.availMem / 1048576)
                .put("aparelho", "${Build.MANUFACTURER} ${Build.MODEL}" + (if (Build.VERSION.SDK_INT >= 31) " (${Build.SOC_MODEL})" else "") +
                    " · Android ${Build.VERSION.RELEASE}").toString()
        }
    }
}
