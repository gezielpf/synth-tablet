package br.gezielpf.synthtablet

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel

/**
 * Os arquivos SF2 que o usuario escolheu. Nada e copiado: o app guarda a permissao do Android
 * para ler o arquivo (ou a pasta inteira) no lugar onde ele ja esta.
 * Na hora de escolher, so a tabela de timbres e lida (rapido); as amostras sao lidas quando o
 * som e usado.
 */
class Biblioteca(private val ctx: Context) {
    class Timbre(val nome: String, val banco: Int, val prog: Int)
    class Arquivo(
        val id: Int, val nome: String, val uri: String?, val caminho: String?, val arvore: String?,
        val pasta: String, val bytes: Long, val amostras: Long, val timbres: List<Timbre>, val erro: String?,
    )

    private val arq = File(ctx.filesDir, "biblioteca.json")
    val arquivos = mutableListOf<Arquivo>()
    private var proxId = 1

    init { ler(); migrarAntigos() }

    @Synchronized fun json(): String {
        val a = JSONArray()
        for (f in arquivos) a.put(paraJson(f))
        return a.toString()
    }

    @Synchronized fun porId(id: Int) = arquivos.firstOrNull { it.id == id }

    // ------------------------------------------------------------ guardar
    private fun paraJson(f: Arquivo) = JSONObject().apply {
        put("id", f.id); put("nome", f.nome); put("uri", f.uri ?: JSONObject.NULL); put("caminho", f.caminho ?: JSONObject.NULL)
        put("arvore", f.arvore ?: JSONObject.NULL); put("pasta", f.pasta); put("bytes", f.bytes); put("amostras", f.amostras)
        put("erro", f.erro ?: JSONObject.NULL)
        put("timbres", JSONArray().apply { f.timbres.forEach { put(JSONArray().put(it.nome).put(it.banco).put(it.prog)) } })
    }

    private fun ler() {
        if (!arq.exists()) return
        try {
            val a = JSONArray(arq.readText())
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                val ts = o.getJSONArray("timbres")
                val lista = (0 until ts.length()).map { k -> ts.getJSONArray(k).let { Timbre(it.getString(0), it.getInt(1), it.getInt(2)) } }
                arquivos.add(Arquivo(o.getInt("id"), o.getString("nome"), o.optStr("uri"), o.optStr("caminho"), o.optStr("arvore"),
                    o.optString("pasta", ""), o.optLong("bytes"), o.optLong("amostras"), lista, o.optStr("erro")))
                proxId = maxOf(proxId, o.getInt("id") + 1)
            }
        } catch (e: Exception) { arquivos.clear() }
    }

    private fun JSONObject.optStr(k: String): String? = if (isNull(k) || !has(k)) null else getString(k)

    @Synchronized private fun salvar() {
        val tmp = File(arq.path + ".tmp")
        tmp.writeText(json())
        tmp.renameTo(arq)
    }

    // o app de teste copiava o ultimo arquivo para dentro do app: entra na lista tambem
    private fun migrarAntigos() {
        val dir = File(ctx.filesDir, "sons")
        val fs = dir.listFiles { f -> f.name.endsWith(".sf2", true) } ?: return
        var mudou = false
        for (f in fs) {
            if (arquivos.any { it.caminho == f.path }) continue
            val (amostras, ts, erro) = lerCabecalho { FileInputStream(f).channel }
            arquivos.add(Arquivo(proxId++, nomeUnico(f.name), null, f.path, null, "", f.length(), amostras, ts, erro))
            mudou = true
        }
        if (mudou) salvar()
    }

    // ------------------------------------------------------------ adicionar
    @Synchronized private fun nomeUnico(n: String): String {
        if (arquivos.none { it.nome.equals(n, true) }) return n
        val base = n.substringBeforeLast('.'); val ext = n.substringAfterLast('.', "sf2")
        var k = 2
        while (arquivos.any { it.nome.equals("$base ($k).$ext", true) }) k++
        return "$base ($k).$ext"
    }

    /** Arquivos escolhidos um a um. */
    fun adicionarArquivos(uris: List<Uri>, progresso: (String) -> Unit): Int {
        var n = 0
        uris.forEachIndexed { i, uri ->
            runCatching { ctx.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            val (nome, tam) = nomeETamanho(uri)
            if (!nome.endsWith(".sf2", true)) { progresso("Só arquivos SF2: $nome"); return@forEachIndexed }
            if (synchronized(this) { arquivos.any { it.uri == uri.toString() } }) return@forEachIndexed
            progresso("Lendo ${i + 1} de ${uris.size}: $nome")
            if (adicionar(uri, null, nome, "", tam)) n++
        }
        salvar()
        return n
    }

    /** Uma pasta inteira (e as subpastas): o nome das pastas ajuda a escolher a familia. */
    fun adicionarPasta(arvore: Uri, progresso: (String) -> Unit): Int {
        runCatching { ctx.contentResolver.takePersistableUriPermission(arvore, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val raizId = DocumentsContract.getTreeDocumentId(arvore)
        val raizNome = nomeDoc(arvore, raizId) ?: "pasta"
        val achados = mutableListOf<Triple<String, String, Pair<String, Long>>>()   // (docId, pasta, (nome, tamanho))
        progresso("Procurando arquivos SF2 em $raizNome…")
        varrer(arvore, raizId, raizNome, 0, achados)
        var n = 0
        achados.forEachIndexed { i, (docId, pasta, nt) ->
            val uri = DocumentsContract.buildDocumentUriUsingTree(arvore, docId)
            if (synchronized(this) { arquivos.any { it.uri == uri.toString() } }) return@forEachIndexed
            progresso("Lendo ${i + 1} de ${achados.size}: ${nt.first}")
            if (adicionar(uri, arvore.toString(), nt.first, pasta, nt.second)) n++
            if (i % 10 == 9) salvar()
        }
        salvar()
        progresso(if (achados.isEmpty()) "Nenhum arquivo SF2 em $raizNome" else "$n arquivo(s) novo(s) de $raizNome")
        return n
    }

    private fun varrer(arvore: Uri, docId: String, pasta: String, nivel: Int, saida: MutableList<Triple<String, String, Pair<String, Long>>>) {
        if (nivel > 5) return
        val filhos = DocumentsContract.buildChildDocumentsUriUsingTree(arvore, docId)
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE)
        val itens = mutableListOf<Array<Any?>>()
        try {
            ctx.contentResolver.query(filhos, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) itens.add(arrayOf(c.getString(0), c.getString(1), c.getString(2), if (c.isNull(3)) 0L else c.getLong(3)))
            }
        } catch (e: Exception) { return }
        itens.sortBy { (it[1] as String?)?.lowercase() ?: "" }
        for (it in itens) {
            val id = it[0] as String; val nome = (it[1] as String?) ?: continue; val mime = it[2] as String?
            if (nome.startsWith(".")) continue
            if (mime == DocumentsContract.Document.MIME_TYPE_DIR) varrer(arvore, id, "$pasta/$nome", nivel + 1, saida)
            else if (nome.endsWith(".sf2", true)) saida.add(Triple(id, pasta, nome to (it[3] as Long)))
        }
    }

    private fun adicionar(uri: Uri, arvore: String?, nome: String, pasta: String, tam: Long): Boolean {
        val (amostras, ts, erro) = lerCabecalho {
            val pfd = ctx.contentResolver.openFileDescriptor(uri, "r") ?: throw Exception("não abriu")
            FileInputStream(pfd.fileDescriptor).channel.also { canalFechar = pfd }
        }
        synchronized(this) {
            arquivos.add(Arquivo(proxId++, nomeUnico(nome), uri.toString(), null, arvore, pasta, tam, amostras, ts, erro))
        }
        return true
    }

    private var canalFechar: java.io.Closeable? = null

    /** Le so a tabela de timbres (phdr) e o tamanho das amostras (smpl) do SF2. */
    private fun lerCabecalho(abrir: () -> FileChannel): Triple<Long, List<Timbre>, String?> {
        var ch: FileChannel? = null
        try {
            ch = abrir()
            val tam = ch.size()
            fun ler(pos: Long, n: Int): ByteBuffer {
                val b = ByteBuffer.allocate(n).order(ByteOrder.LITTLE_ENDIAN)
                var p = pos
                while (b.hasRemaining()) { val r = ch.read(b, p); if (r <= 0) break; p += r }
                b.flip(); return b
            }
            fun id(b: ByteBuffer, o: Int) = String(ByteArray(4) { b.get(o + it) }, Charsets.US_ASCII)
            val h = ler(0, 12)
            if (h.limit() < 12 || id(h, 0) != "RIFF" || id(h, 8) != "sfbk") return Triple(0, emptyList(), "não é um arquivo SF2")
            val fim = minOf(tam, 8L + (h.getInt(4).toLong() and 0xFFFFFFFFL))
            var pos = 12L
            var amostras = 0L
            var phdr: ByteBuffer? = null
            while (pos + 8 <= fim) {
                val c = ler(pos, 12)
                val nomeC = id(c, 0); val sz = c.getInt(4).toLong() and 0xFFFFFFFFL
                if (nomeC == "LIST" && c.limit() >= 12) {
                    val tipo = id(c, 8)
                    var p = pos + 12; val f = minOf(fim, pos + 8 + sz)
                    while (p + 8 <= f) {
                        val s = ler(p, 8); val sn = id(s, 0); val ss = s.getInt(4).toLong() and 0xFFFFFFFFL
                        if (tipo == "sdta" && sn == "smpl") amostras = ss
                        if (tipo == "pdta" && sn == "phdr" && ss < 4_000_000) phdr = ler(p + 8, ss.toInt())
                        p += 8 + ss + (ss and 1)
                    }
                }
                pos += 8 + sz + (sz and 1)
            }
            val b = phdr ?: return Triple(amostras, emptyList(), "SF2 sem tabela de timbres")
            val n = b.limit() / 38 - 1                               // o ultimo e o marcador de fim
            val ts = mutableListOf<Timbre>()
            for (i in 0 until n) {
                val o = i * 38
                val bs = ByteArray(20) { b.get(o + it) }
                val z = bs.indexOf(0).let { if (it < 0) 20 else it }
                val nome = String(bs, 0, z, Charsets.ISO_8859_1).trim()
                ts.add(Timbre(nome, b.getShort(o + 22).toInt() and 0xFFFF, b.getShort(o + 20).toInt() and 0xFFFF))
            }
            ts.sortWith(compareBy({ it.banco }, { it.prog }))
            if (ts.isEmpty()) return Triple(amostras, ts, "SF2 sem timbres")
            if (amostras == 0L) return Triple(0, ts, "SF2 sem amostras (talvez seja SF3, que este app não lê)")
            return Triple(amostras, ts, null)
        } catch (e: Exception) {
            return Triple(0, emptyList(), "não abriu: ${e.message ?: e.javaClass.simpleName}")
        } finally {
            runCatching { ch?.close() }
            runCatching { canalFechar?.close() }; canalFechar = null
        }
    }

    private fun nomeETamanho(uri: Uri): Pair<String, Long> {
        try {
            ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) return (c.getString(0) ?: "som.sf2") to (if (c.isNull(1)) 0L else c.getLong(1))
            }
        } catch (e: Exception) {}
        return (uri.lastPathSegment ?: "som.sf2") to 0L
    }

    private fun nomeDoc(arvore: Uri, docId: String): String? = try {
        ctx.contentResolver.query(DocumentsContract.buildDocumentUriUsingTree(arvore, docId),
            arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (e: Exception) { null }

    // ------------------------------------------------------------ tirar da lista
    fun apagar(id: Int) {
        val f = synchronized(this) { arquivos.firstOrNull { it.id == id }?.also { arquivos.remove(it) } } ?: return
        if (f.caminho != null) runCatching { File(f.caminho).delete() }
        val ainda = synchronized(this) { f.arvore != null && arquivos.any { it.arvore == f.arvore } }
        val perm = f.arvore ?: f.uri
        if (perm != null && !ainda) runCatching { ctx.contentResolver.releasePersistableUriPermission(Uri.parse(perm), Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        salvar()
    }

    // ------------------------------------------------------------ carregar no motor
    /** Carrega o arquivo inteiro no motor; devolve o numero do SoundFont ou -1 e o motivo. */
    fun carregar(id: Int): Pair<Int, String?> {
        val f = porId(id) ?: return -1 to "arquivo não está mais na lista"
        if (f.caminho != null) return Motor.carregarSf(f.caminho).let { it to (if (it < 0) "não abriu" else null) }
        val uri = Uri.parse(f.uri ?: return -1 to "sem endereço")
        return try {
            ctx.contentResolver.openFileDescriptor(uri, "r")?.use { pfd ->
                val sf = Motor.carregarSf("fd:${pfd.fd}|${f.id}")
                sf to (if (sf < 0) "não abriu (arquivo com defeito?)" else null)
            } ?: (-1 to "não abriu")
        } catch (e: SecurityException) {
            -1 to "sem permissão: adicione o arquivo de novo"
        } catch (e: Exception) {
            -1 to "não achei o arquivo (foi movido ou apagado?)"
        }
    }
}
