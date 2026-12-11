// Ligacao do painel com o app Android (motor nativo). No navegador, NATIVO fica falso e nada
// daqui e usado.
import { Launchkey } from './launchkey.js';

export const NATIVO = typeof window !== 'undefined' && !!window.Nativo;
const N = NATIVO ? window.Nativo : null;

// ------------------------------------------------------------ familias automaticas
// Mesma ideia do notebook: primeiro o nome da pasta; depois o nome do som; arquivo de um
// instrumento so usa o nome do arquivo; banco completo no padrao GM usa o numero do programa.
const plano = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PASTAS = [['bateria', 'bateria'], ['batera', 'bateria'], ['drum', 'bateria'],
  ['acordeon', 8], ['acordeao', 8], ['sanfon', 8], ['accord', 8], ['violao', 9], ['violoes', 9], ['guitar', 9],
  ['sax', 10], ['flaut', 10], ['wind', 10], ['sopro', 10], ['madeira', 10], ['sino', 11], ['bell', 11],
  ['efeito', 12], ['fx', 12], ['etnic', 13], ['ethnic', 13], ['percuss', 14], ['livre', 15],
  ['pianoel', 1], ['epiano', 1], ['eletric', 1], ['electric', 1], ['rhodes', 1], ['piano', 0],
  ['orgao', 2], ['organ', 2], ['corda', 3], ['string', 3], ['orquestr', 3], ['fundo', 4], ['lead', 5], ['sintet', 5], ['synth', 5],
  ['baixo', 6], ['bass', 6], ['coral', 7], ['metais', 7], ['metal', 7], ['choir', 7], ['brass', 7], ['voz', 7], ['vozes', 7]];

export function familiaDaPasta(nome) {
  const n = plano(nome).replace(/[^a-z0-9]/g, '');
  if (!n) return null;
  if (/^[1-8](\D|$)/.test(n)) return +n[0] - 1;                 // "1 Piano", "2-Piano eletrico"...
  if (n.startsWith('pad') && !n.startsWith('padr')) return 4;
  for (const [k, f] of PASTAS) if (n.startsWith(k)) return f;
  return null;
}

const PALAVRAS = [
  [1, /rhodes|wurli|e\.\s?piano|epiano|e-piano|el\.\s?piano|elec(tric)?\.?\s?piano|piano el[eé]t|dx\s?7|fm piano|clav|tine|suitcase|\bep\b/],
  [8, /accordion|acorde[oã]o?n?|sanfona|bandoneon|musette/],
  [2, /organ|[oó]rg[aã]o|hammond|leslie|drawbar|\bb-?3\b/],
  [10, /\bsax|flute|flauta|clarinet|clarinete|\boboe|obo[eé]|bassoon|fagote|piccolo|recorder|whistle|harmonica|gaita\b/],
  [6, /bass|baixo/],
  [9, /guitar|guitarra|viol[aã]o|nylon|\bgtr|\bdist(ortion)?\b|overdrive/],
  [3, /string|cordas|violin|violino|\bviola\b|cello|orchestra|orquestra|\bharp\b|harpa|pizz|ensemble/],
  [7, /choir|coral|\bvoice|\bvox|\baah|\booh|brass|metais|trumpet|trompete|trombone|\bhorns?\b|trompa|\btuba/],
  [11, /\bbells?\b|\bsinos?\b|chime|glock|celest|music ?box|marimba|xylo|vibra|kalimba|tubular/],
  [13, /sitar|koto|shamisen|shakuhachi|bagpipe|gaita de fole|banjo|bandolim|mandolin|viola caipira|cavaquinho|berimbau/],
  [4, /\bpads?\b|atmos|ambient|sweep|\bwarm pad/],
  [5, /\blead|\bsaw|square|synth|moog|analog|pulse/],
  [12, /\bfx\b|efeito/],
  [14, /timpani|t[ií]mpano|conga|bongo|taiko|percuss|agogo|steel ?drum|woodblock/],
  [0, /piano|grand|upright|steinway|honky|harpsi|cravo|kronos|montage|motif|\bnord\b|\bcp ?\d/],
];
function familiaDoNome(t) {
  const n = plano(t);
  if (!n) return null;
  for (const [f, re] of PALAVRAS) if (re.test(n)) return f;
  return null;
}
function familiaGM(p) {
  if (p === 4 || p === 5) return 1;
  if (p <= 7) return 0;
  if (p <= 15) return 11;
  if (p <= 20) return 2;
  if (p === 21 || p === 23) return 8;
  if (p === 22) return 10;
  if (p <= 31) return 9;
  if (p <= 39) return 6;
  if (p <= 46) return 3;
  if (p === 47) return 14;
  if (p <= 51) return 3;
  if (p <= 54) return 7;
  if (p === 55) return 3;              // orchestra hit
  if (p <= 63) return 7;
  if (p <= 79) return 10;
  if (p <= 87) return 5;
  if (p <= 103) return 4;              // 88-95 pads e 96-103 efeitos de sintetizador (soam como pads)
  if (p <= 111) return 13;
  if (p <= 119) return 14;
  return null;                         // 120-127: barulhos (traste, respiracao, mar, passaro, telefone...)
}
// efeitos sonoros que nao sao instrumentos: ficam fora dos pads
const BARULHO = /fret ?noise|breath ?noise|seashore|\bbird|tweet|telephone|phone ?ring|helicopter|applause|aplauso|gun ?shot|\btiro\b|explos|thunder|trov[aã]o|scratch|\bsfx\b|footstep|\bdoor\b|car[- ]?(pass|engine|crash|stop)|\btrain\b|\bjet\b|\bdog\b|\bhorse|laugh|scream|heart ?beat|\bclock\b|siren|sirene/;
const ehBarulho = (nome) => BARULHO.test(plano(nome));

/** Familia de cada timbre de um arquivo: numero 0-15 ou 'bateria'. */
export function familiasAuto(pasta, arquivo, timbres) {
  let daPasta = null;
  const partes = String(pasta || '').split('/').filter(Boolean);
  for (let i = partes.length - 1; i >= 0 && daPasta === null; i--) daPasta = familiaDaPasta(partes[i]);
  const base = String(arquivo || '').replace(/\.sf2$/i, '');
  const n = timbres.length;
  const soBateria = n > 0 && timbres.every((t) => t.banco >= 128);
  return timbres.map((t) => {
    if (ehBarulho(t.nome)) return null;
    if (n >= 16 && t.banco < 128 && t.prog >= 120 && !familiaDoNome(t.nome)) return null;
    if (t.banco >= 128 && t.prog === 56 && n >= 16) return null;          // kit de efeitos do GM
    if (daPasta === 'bateria' || t.banco >= 128 || soBateria) return 'bateria';
    if (daPasta !== null) return daPasta;
    let f = familiaDoNome(t.nome);
    if (f === null && n <= 4) f = familiaDoNome(base);
    if (f === null && n >= 16) return familiaGM(t.prog);
    if (f === null) f = familiaDoNome(base);
    return f === null ? 15 : f;
  });
}

// ------------------------------------------------------------ eventos vindos do Android
const ouvintes = [];
export function aoEvento(fn) { ouvintes.push(fn); }
if (NATIVO) window.nativoEvento = (e) => { for (const fn of ouvintes) { try { fn(e); } catch (x) { console.error(x); } } };

// ------------------------------------------------------------ som
export class SomNativo {
  constructor() {
    this.bancos = new Map();          // nome do arquivo -> { id (SoundFont no motor), mb, usado }
    this.carregando = new Map();
    this.limiteMb = 2500;
    this.medidor = { vozes: 0, picoVozes: 0, carga: 0 };
    this.info = {};
    this.aoMedir = null;
    this.pedidos = new Map(); this.proxPedido = 1;
    this.ctx = null;
    aoEvento((e) => {
      if (e.tipo !== 'carregado') return;
      const p = this.pedidos.get(e.req);
      if (!p) return;
      this.pedidos.delete(e.req);
      if (e.sf >= 0) p.ok(e.sf); else p.falha(new Error(e.erro || 'não abriu'));
    });
  }

  async iniciar() {
    const r = String(N.iniciar());
    const taxa = +(r.split('|')[1] || 48000);
    this.ctx = { sampleRate: taxa, state: r.startsWith('ok') ? 'running' : 'erro', baseLatency: 0, outputLatency: 0,
      get currentTime() { return performance.now() / 1000; }, resume() {} };
    if (!r.startsWith('ok')) throw new Error(r);
    try { const m = JSON.parse(N.memoria()); this.memoria = m; this.limiteMb = Math.max(1000, Math.min(3500, Math.round(m.total * 0.4))); } catch (e) {}
    this.medir();
    setInterval(() => this.medir(), 250);
  }

  medir() {
    try {
      const i = JSON.parse(N.info());
      this.info = i;
      this.medidor = { vozes: i.vozes | 0, picoVozes: i.picoVozes | 0, carga: Math.round(i.carga || 0) };
      if (this.aoMedir) this.aoMedir(this.medidor);
    } catch (e) {}
  }

  atrasoMs() { return Math.round(this.info.atraso > 0 ? this.info.atraso : 0); }
  falhas() { return typeof this.info.falhasDesde === 'number' ? this.info.falhasDesde : null; }

  post(m) {
    switch (m.t) {
      case 'on': N.nota(m.ch, m.k, m.v); break;
      case 'off': N.nota(m.ch, m.k, 0); break;
      case 'vol': N.vol(m.ch, Math.round(Math.sqrt(Math.max(0, Math.min(1, m.v))) * 127)); break;
      case 'tudo-off': N.tudoOff(m.ch); break;
      case 'panico': N.silencio(); break;
      case 'max': N.polifonia(m.v); break;
      default: break;
    }
  }

  setGeral(v) { N.geral(Math.round(v)); }

  mbUsados() { let t = 0; for (const b of this.bancos.values()) t += b.mb; return t; }

  pedirArquivo(idArq) {
    return new Promise((ok, falha) => { const req = this.proxPedido++; this.pedidos.set(req, { ok, falha }); N.carregar(req, idArq); });
  }

  // garante o arquivo na memoria do motor; 'emUso' = nomes que nao podem sair para abrir espaco
  async garantir(nome, sf, emUso) {
    const b = this.bancos.get(nome);
    if (b) { b.usado = performance.now(); return b.id; }
    if (this.carregando.has(nome)) return this.carregando.get(nome);
    const p = (async () => {
      const mb = sf.bytesAmostras / 1048576;
      const livres = [...this.bancos.entries()].filter(([n]) => !emUso.has(n)).sort((a, b2) => a[1].usado - b2[1].usado);
      while (this.mbUsados() + mb > this.limiteMb && livres.length) {
        const [n, x] = livres.shift();
        N.descarregar(x.id);
        this.bancos.delete(n);
      }
      const id = await this.pedirArquivo(sf.id);
      this.bancos.set(nome, { id, mb, usado: performance.now() });
      return id;
    })();
    this.carregando.set(nome, p);
    try { return await p; } finally { this.carregando.delete(nome); }
  }

  tirar(nome) {
    const b = this.bancos.get(nome);
    if (!b) return;
    N.descarregar(b.id);
    this.bancos.delete(nome);
  }
}

// ------------------------------------------------------------ arquivos de som
const CHAVE_FAM = 'synth-tablet-familias-nativo';

export class BibliotecaNativa {
  constructor() {
    this.arquivos = [];               // { nome, mb, pasta, id }
    this.sf = new Map();              // nome -> { id, timbres, bytesAmostras, auto }
    this.erros = new Map();
    try { this.familia = JSON.parse(localStorage.getItem(CHAVE_FAM) || '{}'); } catch (e) { this.familia = {}; }
  }

  async atualizar() {
    let lista = [];
    try { lista = JSON.parse(N.biblioteca()); } catch (e) {}
    this.sf.clear(); this.erros.clear();
    this.arquivos = lista.map((a) => ({ nome: a.nome, mb: (a.bytes || 0) / 1048576, pasta: a.pasta || '', id: a.id }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    for (const a of lista) {
      if (a.erro) { this.erros.set(a.nome, a.erro); continue; }
      const timbres = a.timbres.map(([nome, banco, prog]) => ({ nome, banco, prog }));
      this.sf.set(a.nome, { id: a.id, timbres, bytesAmostras: a.amostras || 0, auto: familiasAuto(a.pasta, a.nome, timbres) });
    }
    for (const n of Object.keys(this.familia)) if (!lista.some((a) => a.nome === n)) delete this.familia[n];
    this.salvarFamilias();
  }

  // familia de um timbre: a escolhida pelo usuario para o arquivo, ou a automatica
  famTimbre(nome, i) {
    const sf = this.sf.get(nome);
    if (!sf || !sf.timbres[i]) return null;
    const esc = this.familia[nome];
    if (esc === undefined || esc === 'auto') return sf.auto[i];
    if (esc !== 'bateria' && sf.timbres[i].banco >= 128 && sf.timbres.some((t) => t.banco < 128)) return 'bateria';
    return esc;
  }

  resumo(nome) {
    const sf = this.sf.get(nome);
    if (!sf) return '';
    const cont = new Map();
    sf.timbres.forEach((t, i) => { const f = this.famTimbre(nome, i); cont.set(f, (cont.get(f) || 0) + 1); });
    return [...cont.entries()];
  }

  salvarFamilias() { try { localStorage.setItem(CHAVE_FAM, JSON.stringify(this.familia)); } catch (e) {} }
  setFamilia(nome, fam) { if (fam === 'auto') delete this.familia[nome]; else this.familia[nome] = fam; this.salvarFamilias(); }

  async apagar(nome) {
    const a = this.arquivos.find((x) => x.nome === nome);
    if (a) N.apagar(a.id);
    delete this.familia[nome]; this.salvarFamilias();
  }

  async espaco() {
    let usado = 0;
    for (const a of this.arquivos) usado += a.mb;
    let m = {};
    try { m = JSON.parse(N.memoria()); } catch (e) {}
    return { usado, total: m.total || 0, livre: m.livre || 0, permanente: true };
  }

  async pedirPermanente() { return true; }
}

// ------------------------------------------------------------ teclado
export class LaunchkeyNativo extends Launchkey {
  constructor(o) {
    super(o);
    this.sysex = true;
    this.est = { conectado: false, daw: false, descricao: '' };
    this.fila = []; this.tFila = 0;
    window.nativoDaw = (a, b, c) => this.aoDaw(a, b, c);
    window.nativoTeclado = (ligou) => { this.ler(); if (this.aoMudar) this.aoMudar(!!ligou); };
  }
  set saiDaw(v) {}
  get saiDaw() { return this.est.conectado; }
  get conectado() { return this.est.conectado; }
  ler() { try { this.est = JSON.parse(N.teclado()); } catch (e) {} }
  async conectar() { this.ler(); if (this.midiPedido) N.procurarTeclado(); this.midiPedido = true; }
  descricao() { this.ler(); return this.est.descricao; }
  enviar(msg) {
    this.fila.push(Array.from(msg, (b) => (b & 0xFF).toString(16)).join(' '));
    if (!this.tFila) this.tFila = setTimeout(() => { this.tFila = 0; const s = this.fila.join(';'); this.fila = []; N.midi(s); }, 0);
  }
  desligarDaw() {}
}
