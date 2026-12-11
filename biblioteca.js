// Os arquivos de som guardados no proprio tablet (armazenamento privado do app).
import { abrirSf2 } from './sf2.js';

const CHAVE_FAM = 'synth-tablet-familias';

export class Biblioteca {
  constructor() {
    this.arquivos = [];               // { nome, mb }
    this.sf = new Map();              // nome -> leitor SF2 (so a tabela de timbres)
    this.erros = new Map();           // nome -> motivo de nao abrir
    try { this.familia = JSON.parse(localStorage.getItem(CHAVE_FAM) || '{}'); } catch (e) { this.familia = {}; }
  }

  async pasta() { return navigator.storage.getDirectory(); }

  // progresso(texto) mostra o que esta sendo aberto; cada arquivo tem prazo para nao travar o app
  async atualizar(progresso) {
    const dir = await comPrazo(this.pasta(), 8000, 'a pasta de sons não abriu');
    const lista = [];
    for await (const [nome, h] of dir.entries()) {
      if (h.kind !== 'file' || /\.crswap$/i.test(nome)) continue;     // .crswap = copia pela metade
      try {
        const f = await comPrazo(h.getFile(), 5000, 'arquivo travado');
        lista.push({ nome, mb: f.size / 1048576 });
      } catch (e) { lista.push({ nome, mb: 0 }); this.erros.set(nome, e.message || String(e)); }
    }
    lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    this.arquivos = lista;
    let k = 0;
    for (const a of lista) {
      k++;
      if (this.sf.has(a.nome) || this.erros.has(a.nome)) continue;
      if (progresso) progresso(`Abrindo ${a.nome} (${k} de ${lista.length})`);
      try {
        const f = await comPrazo((await dir.getFileHandle(a.nome)).getFile(), 5000, 'arquivo travado');
        this.sf.set(a.nome, await comPrazo(abrirSf2(f), 20000, 'demorou demais para abrir'));
      } catch (e) { this.erros.set(a.nome, e.message || String(e)); }
      if (this.familia[a.nome] === undefined) this.familia[a.nome] = adivinharFamilia(a.nome);
    }
    for (const n of Object.keys(this.familia)) if (!lista.some((a) => a.nome === n)) delete this.familia[n];
    this.salvarFamilias();
  }

  salvarFamilias() { try { localStorage.setItem(CHAVE_FAM, JSON.stringify(this.familia)); } catch (e) {} }

  setFamilia(nome, fam) { this.familia[nome] = fam; this.salvarFamilias(); }

  // familia de um timbre: a do arquivo (kits de bateria de um banco misto ficam de fora)
  famTimbre(nome, i) {
    const sf = this.sf.get(nome), fam = this.familia[nome];
    if (!sf || !sf.timbres[i]) return null;
    if (fam !== 'bateria' && sf.timbres[i].banco === 128 && sf.timbres.some((x) => x.banco !== 128)) return null;
    return fam;
  }

  async importar(file, progresso) {
    const dir = await this.pasta();
    const h = await dir.getFileHandle(file.name, { create: true });
    const w = await h.createWritable();
    const passo = 16 * 1048576;
    for (let p = 0; p < file.size; p += passo) {
      await w.write(file.slice(p, Math.min(file.size, p + passo)));
      if (progresso) progresso(Math.min(1, (p + passo) / file.size));
    }
    await w.close();
    this.sf.delete(file.name); this.erros.delete(file.name);
    delete this.familia[file.name];
  }

  async apagar(nome) {
    const dir = await this.pasta();
    await dir.removeEntry(nome);
    this.sf.delete(nome); this.erros.delete(nome);
    delete this.familia[nome]; this.salvarFamilias();
  }

  async espaco() {
    let usado = 0, total = 0, permanente = false;
    try { const e = await navigator.storage.estimate(); usado = e.usage || 0; total = e.quota || 0; } catch (e) {}
    try { permanente = await navigator.storage.persisted(); } catch (e) {}
    return { usado: usado / 1048576, total: total / 1048576, permanente };
  }

  async pedirPermanente() { try { return await navigator.storage.persist(); } catch (e) { return false; } }
}

function comPrazo(p, ms, motivo) {
  return Promise.race([p, new Promise((_, nao) => setTimeout(() => nao(new Error(motivo)), ms))]);
}

// familia pelo nome do arquivo (o usuario pode trocar depois)
const PISTAS = [
  ['bateria', /drum|batera|bateria|kit\b|percuss.*kit/],
  [1, /rhodes|wurl|e\.?\s?piano|epiano|electric\s?(piano|keys|grand)|tine|dx\s?7|dx7|dwgs|piano el/],
  [0, /piano|grand|upright|keys|velvet|valvet|kronos|nord stage|motif|montage/],
  [2, /organ|orgao|órgão|hammond|b3\b|leslie/],
  [3, /string|cordas|violin|cello|orchestra|ensemble/],
  [4, /pad|atmos|ambient|warm|choir pad/],
  [6, /bass|baixo|sub\b/],
  [5, /lead|moog|synth|saw|square|solo|analog|pulse/],
  [7, /choir|coral|brass|metais|trumpet|horn|vox|voice/],
  [8, /accord|acordeon|acordeão|sanfona/],
  [9, /guitar|guit|violao|violão|nylon/],
  [10, /flute|flauta|sax|sopro|clarinet|oboe|wind/],
  [11, /bell|sino|chime|celesta|glock|vibra|marimba/],
  [12, /fx|efeito|sweep|noise/],
  [13, /ethnic|etnic|sitar|koto|shamisen|bandolim|viola caipira/],
];
export function adivinharFamilia(nome) {
  const n = nome.toLowerCase();
  for (const [f, re] of PISTAS) if (re.test(n)) return f;
  return 15;
}
