package br.gezielpf.synthtablet

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * APK de teste: o som sai pelo motor nativo (FluidSynth + Oboe) e o teclado e lido direto
 * pelo Android. Serve para confirmar que acabaram os estalos antes de montar o painel completo.
 */
class MainActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var tTeclado: TextView
    private lateinit var tSom: TextView
    private lateinit var tSaida: TextView
    private lateinit var tBuffer: TextView
    private var sfId = -1
    private var timbres = listOf<Triple<Int, Int, String>>()
    private var timbre = 0
    private var nomeArquivo = ""
    private var rajadas = 4
    private var auto = true
    private var modoReverb = 1      // 0 desligado, 1 leve, 2 completo
    private val historicoFalhas = ArrayDeque<Pair<Long, Long>>()
    private lateinit var bAuto: Button
    private lateinit var bReverb: Button
    private lateinit var bNucleos: Button
    private lateinit var bQualidade: Button
    private lateinit var bVozes: Button
    private var rapidos = true
    private var qualidade = 1          // 1 linear (leve), 4 padrao do FluidSynth
    private var vozesMax = 256
    private val notas = AtomicInteger(0)
    private var midi: MidiManager? = null
    private val abertos = mutableListOf<MidiDevice>()
    private val portas = mutableListOf<MidiOutputPort>()
    private var nomeTeclado = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        montarTela()
        val r = Motor.iniciar()
        if (r != "ok") tSaida.text = r
        val prefs = getSharedPreferences("synth", Context.MODE_PRIVATE)
        rajadas = prefs.getInt("rajadas", 4)
        auto = prefs.getBoolean("auto", true)
        modoReverb = prefs.getInt("modoReverb", 1)
        Motor.buffer(rajadas)
        Motor.automatico(auto)
        rapidos = prefs.getBoolean("rapidos", true)
        qualidade = prefs.getInt("qualidade", 1)
        vozesMax = prefs.getInt("vozesMax", 256)
        Motor.nucleosRapidos(rapidos)
        Motor.qualidade(qualidade)
        Motor.polifonia(vozesMax)
        Motor.reverb(modoReverb)
        Motor.reverbQuantidade(prefs.getInt("reverbQtd", 50) / 100f)
        mostrarBuffer()
        prefs.getString("ultimo", null)?.let { caminho ->
            if (File(caminho).exists()) carregar(caminho, prefs.getInt("timbre", 0))
        }
        ligarMidi()
        atualizar()
    }

    // ---------------------------------------------------------------- tela
    private fun texto(t: String, tam: Float, cor: Int = Color.rgb(236, 229, 211)) = TextView(this).apply {
        text = t; textSize = tam; setTextColor(cor); setPadding(0, 8, 0, 8)
    }

    private fun botao(t: String, acao: () -> Unit) = Button(this).apply {
        text = t; textSize = 18f; isAllCaps = false; setOnClickListener { acao() }
    }

    private fun linha(vararg vs: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        vs.forEach { addView(it, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = 16 }) }
    }

    private fun montarTela() {
        val ambar = Color.rgb(255, 180, 74)
        tTeclado = texto("Teclado: procurando…", 20f)
        tSom = texto("Som: nenhum arquivo escolhido (toca um som de teste do motor)", 26f, ambar).apply { typeface = Typeface.MONOSPACE }
        tSaida = texto("", 17f, Color.rgb(142, 148, 155))
        tBuffer = texto("", 18f)
        val volume = SeekBar(this).apply {
            max = 100; progress = 60
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar?, p: Int, u: Boolean) { Motor.ganho(p / 100f) }
                override fun onStartTrackingTouch(s: SeekBar?) {}
                override fun onStopTrackingTouch(s: SeekBar?) {}
            })
        }
        val raiz = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.rgb(22, 25, 29)); setPadding(48, 40, 48, 40)
            addView(texto("Synth Tablet · teste do som nativo", 30f).apply { typeface = Typeface.DEFAULT_BOLD })
            addView(tTeclado)
            addView(tSom)
            addView(linha(botao("Escolher arquivo SF2") { escolher() }, botao("◀ Som") { trocarTimbre(-1) },
                botao("Som ▶") { trocarTimbre(1) }, botao("Tocar acorde de teste") { acordeTeste() }, botao("Silêncio") { Motor.silencio() }))
            addView(texto("Volume", 18f))
            addView(volume, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            bAuto = botao("") { alternarAuto() }
            bReverb = botao("") { alternarReverb() }
            addView(linha(texto("Buffer", 18f), botao("−") { mudarBuffer(-1) }, tBuffer, botao("+") { mudarBuffer(1) }, bAuto, bReverb,
                botao("Zerar medidas") { Motor.zerar(); historicoFalhas.clear() }))
            bNucleos = botao("") { rapidos = !rapidos; Motor.nucleosRapidos(rapidos); salvar(); mostrarBuffer() }
            bQualidade = botao("") { qualidade = if (qualidade == 1) 4 else 1; Motor.qualidade(qualidade); salvar(); mostrarBuffer() }
            bVozes = botao("") {
                vozesMax = when (vozesMax) { 128 -> 192; 192 -> 256; else -> 128 }
                Motor.polifonia(vozesMax); salvar(); mostrarBuffer()
            }
            addView(linha(bNucleos, bQualidade, bVozes))
            val qtd = SeekBar(this@MainActivity).apply {
                max = 100; progress = getSharedPreferences("synth", Context.MODE_PRIVATE).getInt("reverbQtd", 50)
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar?, p: Int, u: Boolean) {
                        Motor.reverbQuantidade(p / 100f)
                        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putInt("reverbQtd", p).apply()
                    }
                    override fun onStartTrackingTouch(s: SeekBar?) {}
                    override fun onStopTrackingTouch(s: SeekBar?) {}
                })
            }
            addView(texto("Quantidade do reverb leve", 18f))
            addView(qtd, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(tSaida)
            addView(texto("Aperte Zerar medidas, toque bastante com pedal até passar de 200 vozes, pare e tire uma foto. Faça isso com o reverb leve e com o completo.", 16f, Color.rgb(142, 148, 155)))
        }
        setContentView(raiz)
    }

    private fun salvar() {
        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putBoolean("rapidos", rapidos)
            .putInt("qualidade", qualidade).putInt("vozesMax", vozesMax).apply()
    }

    private fun mostrarBuffer() {
        bNucleos.text = if (rapidos) "Núcleos rápidos: ligado" else "Núcleos rápidos: desligado"
        bQualidade.text = if (qualidade == 1) "Cálculo: leve" else "Cálculo: completo"
        bVozes.text = "Vozes máx: $vozesMax"
        tBuffer.text = if (auto) "automático" else "$rajadas rajada(s)"
        bAuto.text = if (auto) "Automático: ligado" else "Automático: desligado"
        bReverb.text = when (modoReverb) { 1 -> "Reverb: leve"; 2 -> "Reverb: completo"; else -> "Reverb: desligado" }
    }

    private fun mudarBuffer(d: Int) {
        rajadas = (rajadas + d).coerceIn(1, 16)
        auto = false
        Motor.buffer(rajadas)
        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putInt("rajadas", rajadas).putBoolean("auto", false).apply()
        historicoFalhas.clear()
        mostrarBuffer()
    }

    private fun alternarAuto() {
        auto = !auto
        if (auto) Motor.automatico(true) else Motor.buffer(rajadas)
        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putBoolean("auto", auto).apply()
        historicoFalhas.clear()
        mostrarBuffer()
    }

    private fun alternarReverb() {
        modoReverb = (modoReverb + 1) % 3
        Motor.reverb(modoReverb)
        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putInt("modoReverb", modoReverb).apply()
        mostrarBuffer()
    }

    private fun atualizar() {
        val p = Motor.info().split("|")
        if (p.size >= 21) {
            val agora = System.currentTimeMillis()
            val total = p[7].toLongOrNull() ?: 0
            historicoFalhas.addLast(agora to total)
            while (historicoFalhas.size > 1 && agora - historicoFalhas.first().first > 10_000) historicoFalhas.removeFirst()
            val recentes = total - historicoFalhas.first().second
            val taxaHz = p[0].substringBefore(" ").toIntOrNull() ?: 48000
            val bufMs = (p[2].toIntOrNull() ?: 0) * 1000.0 / taxaHz
            tSaida.text = "Saída: ${p[0]} · ${p[4]} · ${p[5]} · ${p[6]} · rajada ${p[1]} quadros · buffer ${p[2]} (" +
                String.format("%.1f", bufMs) + " ms)${if (p[13] == "1") " automático" else ""} · atraso ${p[3]} ms\n" +
                "Falhas nos últimos 10 s: $recentes (total $total) · carga média ${p[10]}% · pior chamada ${p[11]}% de uma rajada (${p[12]} ms) · vozes ${p[9]}" +
                (if (p[8] != "0") " · saída reaberta ${p[8]}x" else "") + "\n" +
                "Desde o último Zerar: pior chamada ${p[14]}% de uma rajada (${p[15]} ms, com ${p[16]} vozes) · máximo de vozes ${p[17]} · falhas ${p[18]}\n" +
                "Processador: ${p[20]} · ${Build.MANUFACTURER} ${Build.MODEL}" +
                (if (Build.VERSION.SDK_INT >= 31) " (${Build.SOC_MODEL})" else "") + " · Android ${Build.VERSION.RELEASE}"
            if (auto) tBuffer.text = "automático"
        } else tSaida.text = p.joinToString(" ")
        tTeclado.text = if (nomeTeclado.isEmpty()) "Teclado: nenhum encontrado (conecte o Launchkey)" else "Teclado: $nomeTeclado · ${notas.get()} notas recebidas"
        ui.postDelayed({ atualizar() }, 500)
    }

    // ---------------------------------------------------------------- sons
    private fun escolher() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "*/*" }
        @Suppress("DEPRECATION") startActivityForResult(i, 1)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data ?: return
        if (requestCode != 1 || resultCode != RESULT_OK) return
        val nome = nomeDe(uri)
        if (!nome.lowercase().endsWith(".sf2")) { tSom.text = "Escolha um arquivo .sf2"; return }
        tSom.text = "Copiando $nome…"
        Thread {
            try {
                val pasta = File(filesDir, "sons").apply { mkdirs() }
                val destino = File(pasta, nome)
                contentResolver.openInputStream(uri)!!.use { ent -> destino.outputStream().use { ent.copyTo(it, 1 shl 20) } }
                ui.post { carregar(destino.absolutePath, 0) }
            } catch (e: Exception) { ui.post { tSom.text = "Não copiou: ${e.message}" } }
        }.start()
    }

    private fun nomeDe(uri: Uri): String {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) return c.getString(0)
        }
        return uri.lastPathSegment ?: "som.sf2"
    }

    private fun carregar(caminho: String, t: Int) {
        tSom.text = "Carregando ${File(caminho).name}…"
        Thread {
            val inicio = System.currentTimeMillis()
            val id = Motor.carregar(caminho)
            val lista = if (id >= 0) Motor.timbres(id).map { it.split("|", limit = 3) }.filter { it.size == 3 }
                .map { Triple(it[0].toInt(), it[1].toInt(), it[2].trim()) }.sortedWith(compareBy({ it.first }, { it.second })) else emptyList()
            val ms = System.currentTimeMillis() - inicio
            ui.post {
                if (id < 0 || lista.isEmpty()) { tSom.text = "Não abriu: ${File(caminho).name}"; return@post }
                val antigo = sfId
                sfId = id; timbres = lista; nomeArquivo = File(caminho).name.removeSuffix(".sf2").removeSuffix(".SF2")
                timbre = t.coerceIn(0, lista.size - 1)
                escolherTimbre()
                if (antigo >= 0 && antigo != id) Motor.descarregar(antigo)
                getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putString("ultimo", caminho).apply()
                tSom.append("  (abriu em ${ms / 1000.0} s)")
            }
        }.start()
    }

    private fun escolherTimbre() {
        val (banco, prog, nome) = timbres[timbre]
        Motor.programa(0, sfId, banco, prog)
        tSom.text = "Som: ${if (timbres.size == 1 || nome.isEmpty()) nomeArquivo else nome} (${timbre + 1} de ${timbres.size})"
        getSharedPreferences("synth", Context.MODE_PRIVATE).edit().putInt("timbre", timbre).apply()
    }

    private fun trocarTimbre(d: Int) {
        if (timbres.isEmpty()) return
        timbre = (timbre + d + timbres.size) % timbres.size
        escolherTimbre()
    }

    private fun acordeTeste() {
        for (k in intArrayOf(60, 64, 67, 72)) Motor.nota(0, k, 100)
        ui.postDelayed({ for (k in intArrayOf(60, 64, 67, 72)) Motor.nota(0, k, 0) }, 1200)
    }

    // ---------------------------------------------------------------- teclado (MIDI do proprio Android)
    private fun ligarMidi() {
        val mm = getSystemService(Context.MIDI_SERVICE) as? MidiManager
        if (mm == null) { nomeTeclado = ""; tTeclado.text = "Este tablet não tem suporte a MIDI"; return }
        midi = mm
        @Suppress("DEPRECATION") mm.devices.forEach { abrir(it) }
        @Suppress("DEPRECATION") mm.registerDeviceCallback(object : MidiManager.DeviceCallback() {
            override fun onDeviceAdded(info: MidiDeviceInfo) { abrir(info) }
            override fun onDeviceRemoved(info: MidiDeviceInfo) {
                abertos.removeAll { d -> (d.info.id == info.id).also { if (it) d.close() } }
                if (abertos.isEmpty()) nomeTeclado = ""
                Motor.silencio()
            }
        }, ui)
    }

    private fun abrir(info: MidiDeviceInfo) {
        if (info.outputPortCount == 0) return
        val mm = midi ?: return
        mm.openDevice(info, { dev ->
            if (dev == null) return@openDevice
            abertos.add(dev)
            for (i in 0 until info.outputPortCount) {
                dev.openOutputPort(i)?.let { porta -> porta.connect(Receptor()); portas.add(porta) }
            }
            val p = info.properties
            nomeTeclado = (p.getString(MidiDeviceInfo.PROPERTY_NAME) ?: p.getString(MidiDeviceInfo.PROPERTY_PRODUCT) ?: "teclado") +
                " (${info.outputPortCount} porta${if (info.outputPortCount > 1) "s" else ""})"
        }, ui)
    }

    /** Le as mensagens MIDI (com "running status") e manda as do canal 1 para o motor. */
    private inner class Receptor : MidiReceiver() {
        private var status = 0
        private val dados = IntArray(2)
        private var n = 0
        private var sysex = false

        override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
            for (i in offset until offset + count) {
                val b = msg[i].toInt() and 0xFF
                if (b >= 0xF8) continue                       // relogio e afins
                if (b == 0xF0) { sysex = true; continue }
                if (b == 0xF7) { sysex = false; continue }
                if (sysex) continue
                if (b >= 0x80) { status = b; n = 0; continue }
                if (status == 0) continue
                dados[n++] = b
                val tipo = status and 0xF0
                val precisa = if (tipo == 0xC0 || tipo == 0xD0) 1 else 2
                if (n < precisa) continue
                n = 0
                if ((status and 0x0F) != 0) continue           // so o canal 1 (as teclas)
                when (tipo) {
                    0x90 -> { Motor.nota(0, dados[0], dados[1]); if (dados[1] > 0) notas.incrementAndGet() }
                    0x80 -> Motor.nota(0, dados[0], 0)
                    0xB0 -> Motor.cc(0, dados[0], dados[1])
                    0xE0 -> Motor.pitch(0, (dados[1] shl 7) or dados[0])
                }
            }
        }
    }

    override fun onDestroy() {
        portas.forEach { runCatching { it.close() } }
        abertos.forEach { runCatching { it.close() } }
        super.onDestroy()
    }
}
