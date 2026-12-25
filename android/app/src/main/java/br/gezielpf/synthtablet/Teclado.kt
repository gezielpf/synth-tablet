package br.gezielpf.synthtablet

import android.content.Context
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiInputPort
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.os.Handler

/**
 * O Launchkey MK4 tem duas portas: a das teclas (notas, rodas, pedal) e a "DAW" (faders, knobs,
 * pads, botoes). O Android pode dar o mesmo nome as duas, entao o tipo de mensagem decide.
 * As teclas vao direto para o motor (sem passar pela tela); o resto vai para o painel.
 */
class Teclado(private val ctx: Context, private val ui: Handler, private val ouvinte: Ouvinte) {
    interface Ouvinte {
        fun daw(st: Int, d1: Int, d2: Int)
        fun teclas(apertadas: List<Int>)
        fun ponto(k: Int)
        fun mudou(ligouDaw: Boolean)
    }

    companion object {
        val PADS = setOf(0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77)
        val BOTOES = setOf(0x25, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, 0x66, 0x67, 0x68, 0x69, 0x73, 0x74, 0x75, 0x76,
            0x4A, 0x4B, 0x4C, 0x4D, 0x33, 0x34, 0x6A, 0x6B)
        val PAD_NOTAS = intArrayOf(0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77)
        val BATERIA_NOTAS = intArrayOf(40, 41, 42, 43, 48, 49, 50, 51, 36, 37, 38, 39, 44, 45, 46, 47)
        const val CH_BATERIA = 17
    }

    private var mm: MidiManager? = null
    private val dispositivos = mutableListOf<MidiDevice>()
    private val saidas = mutableListOf<MidiOutputPort>()          // o que o teclado manda
    private val entradas = mutableListOf<MidiInputPort>()          // por onde falamos com o teclado
    private var dawSai: MidiInputPort? = null
    var nome = ""; private set
    @Volatile var respostaDaw = false; private set
    private val papel = HashMap<Int, String>()                       // porta -> "daw" | "teclas"
    private val contagem = HashMap<Int, Int>()
    @Volatile var aba = "sons"                                      // aba dos pads no painel
    private val apertadas = Array(2) { BooleanArray(128) }
    private var avisoTeclas = false
    private var principalId = -1                                   // aparelho aberto como teclado 1
    private var principalLaunchkey = false

    /** Qualquer outro controlador conectado vira o teclado 2 (so notas, pedal e rodas). */
    private class Extra(val id: Int, val nome: String, val dev: MidiDevice, val portas: MutableList<MidiOutputPort> = mutableListOf())
    private val extras = mutableListOf<Extra>()
    private val pedindo = HashSet<Int>()                            // aparelhos sendo abertos agora

    val conectado get() = saidas.isNotEmpty()
    val quantos get() = (if (conectado) 1 else 0) + extras.size
    val nomeExtra get() = extras.joinToString(", ") { it.nome }

    fun descricao(): String {
        if (mm == null) return "Este tablet não tem suporte a MIDI"
        if (!conectado) return "Nenhum teclado encontrado. Conecte o Launchkey pelo adaptador USB-C."
        val ps = papel.entries.sortedBy { it.key }.joinToString(" · ") { "porta ${it.key + 1}: ${it.value} (${contagem[it.key] ?: 0} mensagens)" }
        val daw = dawSai?.let { "saída DAW: ${entradas.indexOf(it) + 1} de ${entradas.size}" } ?: "sem saída DAW"
        return "Teclado 1: $nome · $ps · $daw" + (if (respostaDaw) " · modo DAW ativo" else "") +
            (if (extras.isNotEmpty()) " · Teclado 2: $nomeExtra" else "")
    }

    fun ligar() {
        val m = ctx.getSystemService(Context.MIDI_SERVICE) as? MidiManager ?: return
        mm = m
        @Suppress("DEPRECATION") m.devices.forEach { abrir(it) }
        @Suppress("DEPRECATION") m.registerDeviceCallback(object : MidiManager.DeviceCallback() {
            override fun onDeviceAdded(info: MidiDeviceInfo) { abrir(info) }
            override fun onDeviceRemoved(info: MidiDeviceInfo) {
                if (info.id == principalId) { Motor.silencio(); procurarDeNovo(); return }
                val e = extras.firstOrNull { it.id == info.id } ?: return
                fecharExtra(e); Motor.silencio(); ouvinte.mudou(false)
            }
        }, ui)
    }

    fun procurarDeNovo() {
        fecharTudo()
        val m = mm ?: return ligar()
        @Suppress("DEPRECATION") m.devices.sortedByDescending { ehLaunchkey(it) }.forEach { abrir(it) }
        ouvinte.mudou(false)
    }

    private fun fecharExtra(e: Extra) {
        e.portas.forEach { runCatching { it.close() } }
        runCatching { e.dev.close() }
        extras.remove(e)
    }

    private fun fecharTudo() {
        saidas.forEach { runCatching { it.close() } }; saidas.clear()
        entradas.forEach { runCatching { it.close() } }; entradas.clear()
        dispositivos.forEach { runCatching { it.close() } }; dispositivos.clear()
        dawSai = null; respostaDaw = false; papel.clear(); contagem.clear(); nome = ""
        extras.toList().forEach { fecharExtra(it) }
        principalId = -1; principalLaunchkey = false; pedindo.clear()
    }

    private fun ehLaunchkey(info: MidiDeviceInfo): Boolean {
        val p = info.properties
        val t = listOfNotNull(p.getString(MidiDeviceInfo.PROPERTY_NAME), p.getString(MidiDeviceInfo.PROPERTY_PRODUCT),
            p.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER)).joinToString(" ")
        return Regex("launchkey|novation", RegexOption.IGNORE_CASE).containsMatchIn(t)
    }

    private fun abrir(info: MidiDeviceInfo) {
        val m = mm ?: return
        if (info.outputPortCount == 0 || info.type == MidiDeviceInfo.TYPE_VIRTUAL) return
        if (info.id == principalId || extras.any { it.id == info.id } || info.id in pedindo) return
        if (principalId >= 0) {
            // um Launchkey chegou depois de outro controlador: ele vira o teclado 1
            if (ehLaunchkey(info) && !principalLaunchkey) { procurarDeNovo(); return }
            abrirExtra(info); return
        }
        principalId = info.id
        principalLaunchkey = ehLaunchkey(info)
        m.openDevice(info, { dev ->
            if (dev == null) { principalId = -1; return@openDevice }
            dispositivos.add(dev)
            val p = info.properties
            nome = p.getString(MidiDeviceInfo.PROPERTY_NAME) ?: p.getString(MidiDeviceInfo.PROPERTY_PRODUCT) ?: "teclado"
            for (i in 0 until info.outputPortCount) {
                dev.openOutputPort(i)?.let { porta -> porta.connect(Receptor(i)); saidas.add(porta) }
                papel[i] = if (info.outputPortCount > 1 && i == 1) "daw" else "teclas"
            }
            for (i in 0 until info.inputPortCount) dev.openInputPort(i)?.let { entradas.add(it) }
            dawSai = if (entradas.size > 1) entradas[1] else entradas.firstOrNull()
            if (!principalLaunchkey) { ouvinte.mudou(false); return@openDevice }   // controlador comum: so as teclas
            ligarDaw()
            ui.postDelayed({                                       // sem resposta: tenta a outra porta
                if (!respostaDaw && entradas.size > 1) {
                    dawSai = entradas.firstOrNull { it != dawSai }
                    ligarDaw()
                }
            }, 1500)
            ouvinte.mudou(false)
        }, ui)
    }

    private fun abrirExtra(info: MidiDeviceInfo) {
        val m = mm ?: return
        pedindo.add(info.id)
        m.openDevice(info, { dev ->
            pedindo.remove(info.id)
            if (dev == null) return@openDevice
            val p = info.properties
            val e = Extra(info.id, p.getString(MidiDeviceInfo.PROPERTY_NAME) ?: p.getString(MidiDeviceInfo.PROPERTY_PRODUCT) ?: "teclado 2", dev)
            for (i in 0 until info.outputPortCount) dev.openOutputPort(i)?.let { porta -> porta.connect(Receptor(i, 1)); e.portas.add(porta) }
            extras.add(e)
            ouvinte.mudou(false)
        }, ui)
    }

    /** Teclado 2: notas, pedal e rodas vao direto para o motor, para as familias marcadas para ele. */
    private fun mensagemExtra(st: Int, d1: Int, d2: Int, kb: Int = 1) {
        val tipo = st and 0xF0
        if (tipo != 0x90 && tipo != 0x80 && tipo != 0xB0 && tipo != 0xE0) return
        val r = Motor.teclas(st, d1, d2, kb)
        if (r >= 1000) { val k = r - 1000; ui.post { ouvinte.ponto(k) }; return }
        if (tipo == 0x90 || tipo == 0x80) avisarTeclas(kb, d1, tipo == 0x90 && d2 > 0)
    }

    private fun avisarTeclas(kb: Int, k: Int, on: Boolean) {
        synchronized(apertadas) { apertadas[kb][k] = on }
        if (!avisoTeclas) {                                          // a tela recebe no maximo 20 vezes por segundo
            avisoTeclas = true
            ui.postDelayed({
                avisoTeclas = false
                val l = synchronized(apertadas) { (0 until 128).filter { apertadas[0][it] || apertadas[1][it] } }
                ouvinte.teclas(l)
            }, 50)
        }
    }

    private fun ligarDaw() {
        val s = dawSai ?: return
        enviar(s, byteArrayOf(0x9F.toByte(), 0x0C, 0x7F))           // liga o modo DAW
        ui.postDelayed({
            enviar(s, byteArrayOf(0xB6.toByte(), 0x1D, 0x02))       // pads no layout DAW
            enviar(s, byteArrayOf(0xB6.toByte(), 0x1E, 0x02))       // knobs absolutos
            enviar(s, byteArrayOf(0xB6.toByte(), 0x1F, 0x01))       // faders no modo volume
            ouvinte.mudou(true)
        }, 120)
    }

    fun desligarDaw() { dawSai?.let { enviar(it, byteArrayOf(0x9F.toByte(), 0x0C, 0x00)) } }

    fun enviar(bytes: ByteArray) { dawSai?.let { enviar(it, bytes) } }

    private fun enviar(p: MidiInputPort, b: ByteArray) {
        // sysex vai inteiro; mensagens curtas podem ir juntas
        try { p.send(b, 0, b.size) } catch (e: Exception) {}
    }

    private fun mensagem(porta: Int, st: Int, d1: Int, d2: Int) {
        if (!principalLaunchkey) { mensagemExtra(st, d1, d2, 0); return }    // teclado comum como teclado 1
        val tipo = st and 0xF0
        val ch = st and 0x0F
        contagem[porta] = (contagem[porta] ?: 0) + 1
        val soDaw = st == 0xBF || st == 0xB6 || st == 0x9F || (st == 0xB0 && d1 in BOTOES)
        if (soDaw) {
            if (papel[porta] != "daw") {
                papel[porta] = "daw"
                for (k in papel.keys) if (k != porta && papel[k] == "daw") papel[k] = "teclas"
            }
            if (!respostaDaw) { respostaDaw = true; ui.post { ouvinte.mudou(true) } }
        }
        val soTeclas = tipo == 0xE0 || tipo == 0xD0 || (st == 0xB0 && (d1 == 1 || d1 == 64)) ||
            ((tipo == 0x90 || tipo == 0x80) && ch == 0 && d1 !in PADS)
        if (soTeclas && papel[porta] != "teclas" && papel.size > 1) {
            papel[porta] = "teclas"
            for (k in papel.keys) if (k != porta) papel[k] = "daw"
        }
        val paraDaw = when {
            soDaw || (ch == 9 && (tipo == 0x90 || tipo == 0x80)) -> true
            soTeclas -> false
            else -> papel[porta] == "daw"
        }
        if (paraDaw) {
            // bateria: direto para o motor, a tela so acende o pad
            if (ch == 9 && (tipo == 0x90 || tipo == 0x80)) Motor.nota(CH_BATERIA, d1, if (tipo == 0x90) d2 else 0)
            else if (aba == "bateria" && ch == 0 && (tipo == 0x90 || tipo == 0x80) && d1 in PADS) {
                val k = PAD_NOTAS.indexOf(d1)
                Motor.nota(CH_BATERIA, BATERIA_NOTAS[k], if (tipo == 0x90) (if (d2 > 0) d2 else 0) else 0)
            }
            ui.post { ouvinte.daw(st, d1, d2) }
            return
        }
        val r = Motor.teclas(st, d1, d2, 0)
        if (r >= 1000) { val k = r - 1000; ui.post { ouvinte.ponto(k) }; return }
        if (tipo == 0x90 || tipo == 0x80) avisarTeclas(0, d1, tipo == 0x90 && d2 > 0)
    }

    /** Le as mensagens MIDI (com "running status"); sysex e relogio sao ignorados. */
    private inner class Receptor(private val porta: Int, private val kb: Int = 0) : MidiReceiver() {
        private var status = 0
        private val dados = IntArray(2)
        private var n = 0
        private var sysex = false

        override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
            for (i in offset until offset + count) {
                val b = msg[i].toInt() and 0xFF
                if (b >= 0xF8) continue
                if (b == 0xF0) { sysex = true; continue }
                if (b == 0xF7) { sysex = false; continue }
                if (sysex) continue
                if (b >= 0x80) { status = if (b < 0xF0) b else 0; n = 0; continue }
                if (status == 0) continue
                dados[n++] = b
                val tipo = status and 0xF0
                val precisa = if (tipo == 0xC0 || tipo == 0xD0) 1 else 2
                if (n < precisa) continue
                n = 0
                synchronized(this@Teclado) {
                    if (kb == 1) mensagemExtra(status, dados[0], if (precisa == 2) dados[1] else 0)
                    else mensagem(porta, status, dados[0], if (precisa == 2) dados[1] else 0)
                }
            }
        }
    }
}
