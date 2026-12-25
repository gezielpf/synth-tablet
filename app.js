// Synth Tablet: o mesmo synth do notebook, para tocar com o Launchkey no tablet Android.
import { Som } from './audio.js';
import { Biblioteca } from './biblioteca.js';
import { Launchkey, COR } from './launchkey.js';
import { NATIVO, SomNativo, BibliotecaNativa, LaunchkeyNativo, aoEvento } from './nativo.js';

const VERSAO = NATIVO ? 'app ' + window.Nativo.versao() : 't1.9';
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------ constantes
const FAMILIAS = [
  ['Piano', 'Piano', '#4f8dff', COR.AZUL], ['Piano elétrico', 'P. elétrico', '#3fd0d8', COR.CIANO],
  ['Órgão', 'Órgão', '#ff9a3d', COR.LARANJA], ['Cordas', 'Cordas', '#5fd06a', COR.VERDE],
  ['Pads', 'Pads', '#a57bff', COR.ROXO], ['Lead', 'Lead', '#ff6fb1', COR.ROSA],
  ['Baixo', 'Baixo', '#f4d03f', COR.AMARELO], ['Coral e metais', 'Coral', '#ff5c4d', COR.VERMELHO],
  ['Acordeon', 'Acordeon', '#4f8dff', COR.AZUL], ['Violão e guitarra', 'Violão', '#3fd0d8', COR.CIANO],
  ['Sopros', 'Sopros', '#ff9a3d', COR.LARANJA], ['Sinos', 'Sinos', '#5fd06a', COR.VERDE],
  ['Efeitos', 'Efeitos', '#a57bff', COR.ROXO], ['Étnicos', 'Étnicos', '#ff6fb1', COR.ROSA],
  ['Percussão', 'Percussão', '#f4d03f', COR.AMARELO], ['Livre', 'Livre', '#ff5c4d', COR.VERMELHO],
].map(([nome, curto, cor, lk]) => ({ nome, curto, cor, lk }));
const NP = 16, FAIXAS = 8;
const CH_FUNDO = 16, CH_BATERIA = 17;
const PAD_NOTES = [0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77];
const DRUM_PAD_NOTES = [40, 41, 42, 43, 48, 49, 50, 51, 36, 37, 38, 39, 44, 45, 46, 47];
const DRUM_NOMES = ['Bumbo', 'Aro', 'Caixa', 'Palmas', 'Caixa 2', 'Surdo', 'Chimbal', 'Tom grave',
  'Chimbal pé', 'Tom médio', 'Chimbal aberto', 'Tom médio 2', 'Tom agudo', 'Prato', 'Tom agudo 2', 'Condução'];
const TONS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTAS = TONS;
const PAGINAS = [
  ['Filtro', 'Ataque', 'Release', 'Reverb', 'Ressonância', 'Graves', 'Médios', 'Agudos'],
  [null, null, 'Andamento', null, null, null, 'Vol bateria', 'Vol fundo'],
];
const PARAM_INI = { 'Filtro': 127, 'Ataque': 0, 'Release': 0, 'Reverb': 20, 'Ressonância': 0, 'Graves': 64, 'Médios': 64, 'Agudos': 64,
  'Andamento': 51, 'Vol bateria': 100, 'Vol fundo': 80 };
const BTN = { FADER0: 0x25, TRACK_DIR: 0x66, TRACK_ESQ: 0x67, SCENE: 0x68, FUNCAO: 0x69, PLAY: 0x73, STOP: 0x74, REC: 0x75,
  METRO: 0x4C, PAD_CIMA: 0x6A, PAD_BAIXO: 0x6B, PAG: [0x33, 0x34], MEM: [0x4A, 0x4D, 0x4B, 0x76] };
const NMEM = 8;                        // memorias na tela; no teclado: 1-4, e 5-8 segurando o botao do 9o fader
const SEGURA_FAM = 450, MEM_GRAVA = 3000, MEM_APAGA = 10000;
const CHAVE = 'synth-tablet-estado';

const ACORDES = [
  [[0,4,7],""],[[0,3,7],"m"],[[0,3,6],"°"],[[0,4,8],"5+"],[[0,5,7],"sus4"],[[0,2,7],"sus2"],
  [[0,4,7,10],"7"],[[0,4,7,11],"7M"],[[0,3,7,10],"m7"],[[0,3,7,11],"m7M"],[[0,3,6,10],"m7(b5)"],[[0,3,6,9],"°7"],
  [[0,4,7,9],"6"],[[0,3,7,9],"m6"],[[0,5,7,10],"7sus4"],[[0,4,7,2],"add9"],[[0,3,7,2],"m(add9)"],
  [[0,4,10],"7"],[[0,4,11],"7M"],[[0,3,10],"m7"],
  [[0,4,7,10,2],"9"],[[0,4,7,11,2],"7M(9)"],[[0,3,7,10,2],"m9"],[[0,4,7,9,2],"6/9"],[[0,4,7,10,1],"7(b9)"],[[0,4,7,10,3],"7(#9)"],
  [[0,3,7,10,5],"m7(11)"],[[0,4,7,10,9],"7(13)"],[[0,4,7,11,6],"7M(#11)"],[[0,4,8,10],"7(#5)"],[[0,4,6,10],"7(b5)"],[[0,7],"5"]];
function nomeDoAcorde(teclas) {
  if (teclas.length < 2) return '';
  const baixo = Math.min(...teclas) % 12, classes = [...new Set(teclas.map((n) => n % 12))];
  if (classes.length < 2) return '';
  let melhor = null;
  for (const raiz of classes) {
    const rel = new Set(classes.map((c) => (c - raiz + 12) % 12));
    for (const [ints, sufixo] of ACORDES) {
      if (ints.length !== rel.size || !ints.every((i) => rel.has(i % 12))) continue;
      const nota = (raiz === baixo ? 0 : 10) + (sufixo === '6' || sufixo === 'm6' || sufixo.startsWith('sus') ? 3 : 0) + sufixo.length * 0.1;
      if (!melhor || nota < melhor.nota) melhor = { nota, raiz, sufixo };
    }
  }
  if (!melhor) return '';
  return NOTAS[melhor.raiz] + melhor.sufixo + (melhor.raiz !== baixo ? '/' + NOTAS[baixo] : '');
}
const nomeNota = (n) => NOTAS[n % 12] + (Math.floor(n / 12) - 1);

// ------------------------------------------------------------ estado
const E = {
  parts: FAMILIAS.map((f, i) => ({ on: i === 0, vol: i === 0 ? 100 : 0, mao: i === 6 ? 'esq' : 'dir', tec: 'ambos', som: null, pagina: 0 })),
  sel: 0, grupo: 0, geral: 100, params: { ...PARAM_INI }, paginaKnobs: 0,
  split: { on: false, ponto: 60 }, pedalModo: 'substituir', maxVozes: 256, latencia: 'normal',
  memorias: [null, null, null, null, null, null, null, null], memAtual: -1,
  fundo: { on: false, tom: 0, som: null }, bateria: { som: null },
  metro: { on: false }, aba: 'sons',
  nativo: { buffer: 'auto', reverb: 2, calculo: 4, nucleos: true, saida: -1 },
};
function carregarEstado() {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE) || 'null');
    if (!s) return;
    if (Array.isArray(s.parts)) s.parts.forEach((p, i) => { if (E.parts[i]) Object.assign(E.parts[i], p); });
    for (const k of ['sel', 'grupo', 'geral', 'paginaKnobs', 'pedalModo', 'maxVozes', 'latencia', 'aba', 'memAtual', 'vtBase']) if (s[k] !== undefined) E[k] = s[k];
    if (s.params) Object.assign(E.params, s.params);
    if (s.split) Object.assign(E.split, s.split);
    if (s.nativo) Object.assign(E.nativo, s.nativo);
    if (Array.isArray(s.memorias)) E.memorias = s.memorias.slice(0, NMEM).concat(Array(NMEM).fill(null)).slice(0, NMEM);
    if (s.fundo) { E.fundo.tom = s.fundo.tom || 0; E.fundo.som = s.fundo.som || null; }
    if (s.bateria) E.bateria.som = s.bateria.som || null;
  } catch (e) {}
  E.fundo.on = false; E.metro.on = false;
}
let tSalvar = 0;
function salvarJa() {
  clearTimeout(tSalvar);
  E.vtBase = vt.base;
  const s = { ...E, fundo: { tom: E.fundo.tom, som: E.fundo.som }, metro: undefined };
  try { localStorage.setItem(CHAVE, JSON.stringify(s)); } catch (e) {}
}
function salvar() { clearTimeout(tSalvar); tSalvar = setTimeout(salvarJa, 400); sincronizar(); }
// app Android: as teclas vao direto para o motor, que precisa saber quais familias tocam e onde
function sincronizar() {
  if (!NATIVO) return;
  window.Nativo.rota(E.parts.map((p) => (p.on ? 1 : 0)).join(','), E.parts.map((p) => ({ dir: 0, esq: 1, ambas: 2 }[p.mao] ?? 0)).join(','),
    E.parts.map((p) => ({ '1': 0, '2': 1, ambos: 2 }[p.tec] ?? 2)).join(','),
    !!E.split.on, E.split.ponto | 0, E.pedalModo === 'somar' ? 1 : 0);
}
addEventListener('pagehide', salvarJa);
document.addEventListener('visibilitychange', () => { if (document.hidden) salvarJa(); });

// ------------------------------------------------------------ som e sons
const som = NATIVO ? new SomNativo() : new Som();
const bib = NATIVO ? new BibliotecaNativa() : new Biblioteca();
let lk = null;
const carregandoParte = new Set();

// variacoes de uma familia: todos os timbres dos arquivos dessa familia
function variacoes(fam) {
  const out = [];
  // no app: arquivos de um instrumento so primeiro (os maiores antes), bancos completos depois
  const qtd = (a) => (bib.sf.get(a.nome) || { timbres: [] }).timbres.length;
  const arqs = NATIVO ? [...bib.arquivos].sort((a, b) => (qtd(a) > 8) - (qtd(b) > 8) || b.mb - a.mb || a.nome.length - b.nome.length || a.nome.localeCompare(b.nome, 'pt-BR')) : bib.arquivos;
  const vistos = new Set();             // no app: o mesmo nome aparece uma vez so (o primeiro fica)
  for (const a of arqs) {
    const sf = bib.sf.get(a.nome);
    if (!sf) continue;
    const rotulo = a.nome.replace(/\.sf2$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    sf.timbres.forEach((t, i) => {
      if (bib.famTimbre(a.nome, i) !== fam) return;
      const nome = sf.timbres.length === 1 || !t.nome ? rotulo : t.nome;
      if (NATIVO) {
        const chave = nome.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const copia = 'arq:' + sf.bytesAmostras + '|' + t.banco + '|' + t.prog + '|' + t.nome;   // mesmo arquivo em outra pasta
        if (vistos.has(chave) || vistos.has(copia)) return;
        vistos.add(chave); vistos.add(copia);
      }
      out.push({ arq: a.nome, t: i, nome });
    });
  }
  return out;
}
const mesmoSom = (a, b) => !!a && !!b && a.arq === b.arq && a.t === b.t;
function nomeSom(s) {
  if (!s) return '';
  const sf = bib.sf.get(s.arq);
  if (!sf || !sf.timbres[s.t]) return s.arq;
  const t = sf.timbres[s.t];
  return sf.timbres.length === 1 || !t.nome ? s.arq.replace(/\.sf2$/i, '').replace(/_+/g, ' ') : t.nome;
}
function emUso() {
  const u = new Set();
  E.parts.forEach((p) => { if (p.on && p.som) u.add(p.som.arq); });
  if (E.fundo.on && E.fundo.som) u.add(E.fundo.som.arq);
  if (E.bateria.som) u.add(E.bateria.som.arq);
  return u;
}

// coloca no canal 'ch' o som 's' (ou o som de teste, se nao houver)
async function aplicarSom(ch, s, rotulo) {
  if (NATIVO) return aplicarSomNativo(ch, s, rotulo);
  if (!s || !bib.sf.has(s.arq)) { som.post({ t: 'timbre', ch, id: 0, regs: null }); return true; }
  const sf = bib.sf.get(s.arq);
  const t = sf.timbres[s.t];
  if (!t) { som.post({ t: 'timbre', ch, id: 0, regs: null }); return false; }
  const ja = som.bancos.get(s.arq);
  if (!ja) aviso('Carregando', rotulo || nomeSom(s), 60000);
  try {
    const id = await som.garantir(s.arq, sf, emUso());
    som.post({ t: 'timbre', ch, id, regs: sf.regioes(t) });
    if (!ja) aviso('Pronto', rotulo || nomeSom(s));
    return true;
  } catch (e) {
    aviso('Não abriu', s.arq);
    console.error(e);
    return false;
  }
}
async function aplicarSomNativo(ch, s, rotulo) {
  const sf = s && bib.sf.get(s.arq), t = sf && sf.timbres[s.t];
  if (!t) { window.Nativo.programa(ch, -1, 0, 0); return !s; }
  const ja = som.bancos.has(s.arq);
  if (!ja) aviso('Carregando', rotulo || nomeSom(s), 60000);
  try {
    const id = await som.garantir(s.arq, sf, emUso());
    if (window.Nativo.programa(ch, id, t.banco, t.prog) < 0) throw new Error('timbre não encontrado');
    if (!ja) aviso('Pronto', rotulo || nomeSom(s));
    return true;
  } catch (e) {
    aviso('Não abriu', (e.message || '') + ': ' + s.arq, 5000);
    console.error(e);
    return false;
  }
}
async function aplicarParte(i) {
  const p = E.parts[i];
  if (!p.som) { const v = variacoes(i); if (v.length) p.som = { arq: v[0].arq, t: v[0].t }; }
  carregandoParte.add(i); desenhar();
  await aplicarSom(i, p.som, nomeSom(p.som));
  carregandoParte.delete(i); desenhar(); pintar();
}

// ------------------------------------------------------------ parametros
const PARAM_NATIVO = { 'Filtro': 0, 'Ressonância': 1, 'Ataque': 2, 'Release': 3, 'Reverb': 4, 'Graves': 5, 'Médios': 6, 'Agudos': 7 };
function aplicarParam(nome, v) {
  if (NATIVO) {
    if (nome in PARAM_NATIVO) window.Nativo.param(PARAM_NATIVO[nome], v | 0);
    else if (nome === 'Andamento') { if (E.metro.on) window.Nativo.metro(true, bpm()); }
    else if (nome === 'Vol fundo') som.post({ t: 'vol', ch: CH_FUNDO, v: Math.pow(v / 127, 2) });
    else if (nome === 'Vol bateria') som.post({ t: 'vol', ch: CH_BATERIA, v: Math.pow(v / 127, 2) });
    return;
  }
  const P = E.params;
  if (nome === 'Filtro' || nome === 'Ressonância') {
    const mult = Math.pow(2, ((P['Filtro'] - 127) / 127 * 7000) / 1200);
    const q = P['Ressonância'] / 127 * 24;
    som.post({ t: 'filtro16', v: mult, q });
  } else if (nome === 'Ataque' || nome === 'Release') {
    const atk = Math.pow(2, P['Ataque'] / 127 * 10), rel = Math.pow(2, P['Release'] / 127 * 4);
    som.post({ t: 'env16', atk, rel });
  } else if (nome === 'Reverb') som.setReverb(v);
  else if (nome === 'Graves' || nome === 'Médios' || nome === 'Agudos') som.setEq(nome.normalize('NFD').replace(/[̀-ͯ]/g, ''), (v - 64) / 64 * 9);
  else if (nome === 'Andamento') { if (E.metro.on) reiniciarMetro(); }
  else if (nome === 'Vol fundo') som.post({ t: 'vol', ch: CH_FUNDO, v: Math.pow(v / 127, 2) });
  else if (nome === 'Vol bateria') som.post({ t: 'vol', ch: CH_BATERIA, v: Math.pow(v / 127, 2) });
}
function setParam(nome, v, deTela) {
  v = Math.max(0, Math.min(127, Math.round(v)));
  E.params[nome] = v; aplicarParam(nome, v);
  if (deTela) enviarKnobs();
  aviso(nome, valorParam(nome, v), 1200, true);
  salvar(); desenhar();
}
const bpm = () => Math.round(40 + E.params['Andamento'] * 200 / 127);
function valorParam(nome, v) {
  if (nome === 'Graves' || nome === 'Médios' || nome === 'Agudos') { const db = (v - 64) / 64 * 9; return (db > 0 ? '+' : '') + db.toFixed(0) + ' dB'; }
  if (nome === 'Andamento') return bpm() + ' bpm';
  if (nome === 'Reverb' && v === 0) return 'desligado';
  return String(v);
}
function aplicarTudo() {
  for (const n of Object.keys(E.params)) aplicarParam(n, E.params[n]);
  for (let i = 0; i < NP; i++) som.post({ t: 'vol', ch: i, v: Math.pow(E.parts[i].vol / 127, 2) });
  som.setGeral(E.geral);
  som.post({ t: 'max', v: E.maxVozes });
}

// ------------------------------------------------------------ notas
const soando = new Map();     // tecla -> { n, chans }
const pedalPreso = new Map(); // nota -> canais (modo substituir: soltas mas seguras pelo pedal)
const pedalSoma = new Map();  // nota -> canais (modo somar)
const apertadas = new Set();
const volPendente = new Map();
let pedal = false, esperandoPonto = false;

function canaisPara(n) {
  let on = E.parts.map((p, i) => [p, i]).filter(([p]) => p.on);
  if (E.split.on) {
    const lado = n < E.split.ponto ? 'esq' : 'dir';
    const l = on.filter(([p]) => p.mao === lado || p.mao === 'ambas');
    if (l.length) on = l;
  }
  return on.map(([, i]) => i);
}
function noteOn(k, v) {
  if (esperandoPonto) { E.split.ponto = k; esperandoPonto = false; aviso('Ponto de divisão', nomeNota(k)); salvar(); desenhar(); return; }
  const ant = soando.get(k);
  if (ant) for (const c of ant.chans) som.post({ t: 'off', ch: c, k: ant.n });
  const preso = pedalPreso.get(k);
  if (preso) { for (const c of preso) som.post({ t: 'off', ch: c, k }); pedalPreso.delete(k); }
  const chans = canaisPara(k);
  for (const c of chans) if (volPendente.has(c)) { som.post({ t: 'vol', ch: c, v: Math.pow(volPendente.get(c) / 127, 2) }); volPendente.delete(c); }
  soando.set(k, { n: k, chans });
  for (const c of chans) som.post({ t: 'on', ch: c, k, v });
  apertadas.add(k); desenharAcorde();
}
function noteOff(k) {
  const ant = soando.get(k);
  soando.delete(k); apertadas.delete(k); desenharAcorde();
  if (!ant) return;
  if (pedal) {
    const mapa = E.pedalModo === 'substituir' ? pedalPreso : pedalSoma;
    const old = mapa.get(ant.n) || [];
    mapa.set(ant.n, [...new Set([...old, ...ant.chans])]);
    return;
  }
  for (const c of ant.chans) som.post({ t: 'off', ch: c, k: ant.n });
}
function setPedal(on) {
  if (pedal && !on) {
    for (const mapa of [pedalPreso, pedalSoma]) {
      for (const [n, chans] of mapa) {
        if (soando.has(n)) continue;
        for (const c of chans) som.post({ t: 'off', ch: c, k: n });
      }
      mapa.clear();
    }
  }
  pedal = on;
}
function silencio() {
  som.post({ t: 'panico' });
  soando.clear(); pedalPreso.clear(); pedalSoma.clear(); apertadas.clear();
  if (E.fundo.on) pararFundo(true);
  aviso('Silêncio', 'tudo parado');
  desenhar(); pintar();
}

if (NATIVO) {
  window.nativoTeclas = (l) => { apertadas.clear(); for (const k of l) apertadas.add(k); desenharAcorde(); };
  window.nativoPonto = (k) => { E.split.ponto = k; esperandoPonto = false; aviso('Ponto de divisão', nomeNota(k)); salvar(); desenhar(); };
}
function teclaMidi(st, d1, d2) {
  const tipo = st & 0xF0;
  if (tipo === 0x90 && d2 > 0) noteOn(d1, d2);
  else if (tipo === 0x80 || tipo === 0x90) noteOff(d1);
  else if (tipo === 0xB0 && d1 === 64) setPedal(d2 >= 64);
  else if (tipo === 0xE0) { const v = ((d2 << 7) | d1) - 8192; som.post({ t: 'bend16', v: v / 8192 }); }
}

// ------------------------------------------------------------ familias, divisao, grupos
const timersFam = new Map();
let b9 = { segurando: false, usado: false };
function familiaToque(i) {
  const p = E.parts[i];
  if (b9.segurando) { b9.usado = true; trocarMao(i); return; }
  const estavaLigada = p.on;
  p.on = true; E.sel = i; E.grupo = Math.floor(i / FAIXAS);
  if (!estavaLigada) { if (p.vol === 0) { p.vol = 90; som.post({ t: 'vol', ch: i, v: Math.pow(90 / 127, 2) }); } aplicarParte(i); }
  avisoSom(); salvar(); desenhar(); pintar();
}
function familiaDesliga(i) {
  const p = E.parts[i];
  p.on = false;
  som.post({ t: 'tudo-off', ch: i });
  const lig = E.parts.findIndex((q) => q.on);
  if (E.sel === i && lig >= 0) E.sel = lig;
  aviso(FAMILIAS[i].nome, 'desligada');
  salvar(); desenhar(); pintar();
}
function familiaApertou(i) {
  clearTimeout(timersFam.get(i));
  const p = E.parts[i];
  if (p.on && !b9.segurando) timersFam.set(i, setTimeout(() => { timersFam.delete(i); familiaDesliga(i); }, SEGURA_FAM));
  familiaToque(i);
}
function familiaSoltou(i) { clearTimeout(timersFam.get(i)); timersFam.delete(i); }
// dois controladores: cada familia toca no teclado 1, no teclado 2 ou nos dois
let extraAnt = '';
function avisoTeclado2() {
  if (!NATIVO || !lk || !lk.est) return;
  const ex = lk.est.extra || '';
  if (ex && ex !== extraAnt) aviso('Teclado 2: ' + ex, 'a etiqueta T1/T2 embaixo da família escolhe o teclado', 6000, true);
  else if (!ex && extraAnt) aviso('Teclado 2 desconectado', extraAnt, 4000);
  extraAnt = ex;
}
function trocarTeclado(i) {
  const p = E.parts[i], ordem = ['1', '2', 'ambos'];
  p.tec = ordem[(ordem.indexOf(p.tec || 'ambos') + 1) % 3];
  aviso(FAMILIAS[i].nome, { '1': 'só no teclado 1', '2': 'só no teclado 2', ambos: 'nos dois teclados' }[p.tec]);
  salvar(); desenhar();
}
const doisTeclados = () => !!(NATIVO && lk && lk.est && lk.est.quantos >= 2);
function trocarMao(i) {
  const ordem = ['dir', 'esq', 'ambas'];
  const p = E.parts[i];
  p.mao = ordem[(ordem.indexOf(p.mao) + 1) % 3];
  aviso(FAMILIAS[i].nome, { dir: 'mão direita', esq: 'mão esquerda', ambas: 'duas mãos' }[p.mao]);
  salvar(); desenhar();
}
function alternarDivisao() {
  E.split.on = !E.split.on;
  aviso('Divisão', E.split.on ? 'ligada em ' + nomeNota(E.split.ponto) : 'desligada');
  salvar(); desenhar(); pintar();
}
function setGrupo(g) {
  E.grupo = ((g % 2) + 2) % 2;
  aviso('Faders', 'grupo ' + (E.grupo + 1) + ' de 2');
  desenhar(); pintar();
}
function setVolume(i, v) {
  v = Math.max(0, Math.min(127, Math.round(v)));
  E.parts[i].vol = v; volPendente.delete(i);
  som.post({ t: 'vol', ch: i, v: Math.pow(v / 127, 2) });
  salvar(); desenhar();
}
function setGeral(v) { E.geral = Math.max(0, Math.min(127, Math.round(v))); som.setGeral(E.geral); salvar(); desenhar(); }
function escolherVariacao(k) {
  const i = E.sel, vs = variacoes(i);
  if (k >= vs.length) return;
  const p = E.parts[i];
  p.som = { arq: vs[k].arq, t: vs[k].t };
  if (!p.on) { p.on = true; if (p.vol === 0) setVolume(i, 90); }
  aplicarParte(i);
  avisoSom(); salvar(); desenhar(); pintar();
}
function paginaPads(d) {
  if (E.aba !== 'sons') return;
  const p = E.parts[E.sel], n = Math.max(1, Math.ceil(variacoes(E.sel).length / 16));
  p.pagina = Math.max(0, Math.min(n - 1, p.pagina + d));
  desenhar(); pintar();
}

// ------------------------------------------------------------ memorias (trocam sem cortar o som)
const memTimers = new Map();
function memGravar(n) {
  E.memorias[n] = {
    parts: E.parts.map((p) => ({ on: p.on, vol: p.vol, mao: p.mao, tec: p.tec, som: p.som })),
    split: { ...E.split }, sel: E.sel,
    params: Object.fromEntries(Object.entries(E.params).filter(([k]) => !['Andamento', 'Vol fundo', 'Vol bateria'].includes(k))),
  };
  E.memAtual = n;
  aviso('Memória ' + (n + 1), 'gravada'); salvar(); desenhar(); pintar();
}
function memApagar(n) { E.memorias[n] = null; if (E.memAtual === n) E.memAtual = -1; aviso('Memória ' + (n + 1), 'apagada'); salvar(); desenhar(); pintar(); }
function memChamar(n) {
  const m = E.memorias[n];
  if (!m) { aviso('Memória ' + (n + 1) + ' vazia', 'segure 3 s para gravar'); return; }
  m.parts.forEach((d, i) => {
    const p = E.parts[i];
    const mudouSom = d.on && !mesmoSom(d.som, p.som);
    p.on = d.on; p.mao = d.mao || 'dir'; p.tec = d.tec || p.tec || 'ambos'; p.som = d.som || p.som;
    if (p.vol !== d.vol) { p.vol = d.vol; volPendente.set(i, d.vol); if (NATIVO) window.Nativo.volPendente(i, Math.round(Math.sqrt(Math.pow(d.vol / 127, 2)) * 127)); }   // volume novo entra na proxima nota
    if (mudouSom || (d.on && !som.bancos.has((p.som || {}).arq || ''))) aplicarParte(i);
  });
  Object.assign(E.split, m.split || {});
  for (const [k, v] of Object.entries(m.params || {})) { E.params[k] = v; aplicarParam(k, v); }
  E.sel = E.parts[m.sel] && E.parts[m.sel].on ? m.sel : Math.max(0, E.parts.findIndex((p) => p.on));
  E.grupo = Math.floor(E.sel / FAIXAS); E.memAtual = n;
  enviarKnobs();
  const lig = E.parts.filter((p) => p.on).length;
  aviso('Memória ' + (n + 1), lig + (lig === 1 ? ' família' : ' famílias'));
  salvar(); desenhar(); pintar();
}
function memApertou(n, progresso) {
  memSoltou(n, true);
  const t0 = performance.now();
  const st = { feito: false, t: 0 };
  st.t = setInterval(() => {
    const ms = performance.now() - t0;
    if (progresso) progresso(Math.min(1, ms / MEM_GRAVA), ms >= MEM_GRAVA);
    if (ms >= MEM_GRAVA && st.feito !== 'grava') { st.feito = 'grava'; memGravar(n); }
    if (ms >= MEM_APAGA) { st.feito = 'apaga'; memApagar(n); clearInterval(st.t); }
  }, 50);
  memTimers.set(n, st);
}
function memSoltou(n, cancelar) {
  const st = memTimers.get(n);
  if (!st) return;
  clearInterval(st.t); memTimers.delete(n);
  if (!cancelar && !st.feito) memChamar(n);
}

// ------------------------------------------------------------ fundo e bateria
let fundoNotas = [];
function fundoSom() {
  if (E.fundo.som && bib.sf.has(E.fundo.som.arq)) return E.fundo.som;
  const v = variacoes(4);
  return v.length ? { arq: v[0].arq, t: v[0].t } : null;
}
async function tocarFundo(tom) {
  if (tom !== undefined) E.fundo.tom = tom;
  pararFundo(true);
  E.fundo.on = true;
  const s = fundoSom();
  await aplicarSom(CH_FUNDO, s, 'Fundo ' + TONS[E.fundo.tom]);
  som.post({ t: 'vol', ch: CH_FUNDO, v: Math.pow(E.params['Vol fundo'] / 127, 2) });
  if (!E.fundo.on) return;
  const k = E.fundo.tom;
  fundoNotas = [48 + k, 55 + k, 60 + k];
  for (const n of fundoNotas) som.post({ t: 'on', ch: CH_FUNDO, k: n, v: 96 });
  aviso('Fundo em ' + TONS[k], s ? nomeSom(s) : 'som de teste');
  salvar(); desenhar(); pintar();
}
function pararFundo(quieto) {
  for (const n of fundoNotas) som.post({ t: 'off', ch: CH_FUNDO, k: n });
  fundoNotas = []; E.fundo.on = false;
  if (!quieto) aviso('Fundo', 'desligado');
  desenhar(); pintar();
}
function padFundo(i) {
  if (i < 12) { if (E.fundo.on && E.fundo.tom === i) pararFundo(); else tocarFundo(i); return; }
  const v = variacoes(4);
  const k = i - 12;
  if (k < v.length) { E.fundo.som = { arq: v[k].arq, t: v[k].t }; aviso('Som do fundo', v[k].nome); if (E.fundo.on) tocarFundo(); salvar(); desenhar(); pintar(); }
}
let bateriaPronta = null, padBateu = -1, tBateu = 0;
function bateriaSom() {
  if (E.bateria.som && bib.sf.has(E.bateria.som.arq)) return E.bateria.som;
  const v = variacoes('bateria');
  return v.length ? { arq: v[0].arq, t: v[0].t } : null;
}
async function prepararBateria() {
  const s = bateriaSom();
  const chave = s ? s.arq + '#' + s.t : '-';
  if (bateriaPronta === chave) return;
  bateriaPronta = chave;
  await aplicarSom(CH_BATERIA, s, s ? nomeSom(s) : 'Bateria');
  som.post({ t: 'vol', ch: CH_BATERIA, v: Math.pow(E.params['Vol bateria'] / 127, 2) });
}
function bater(nota, vel, on, soTela) {
  prepararBateria();
  if (on) {
    if (!soTela) som.post({ t: 'on', ch: CH_BATERIA, k: nota, v: vel });
    padBateu = DRUM_PAD_NOTES.indexOf(nota); clearTimeout(tBateu); tBateu = setTimeout(() => { padBateu = -1; desenhar(); pintar(); }, 180);
    desenhar(); pintar();
  } else if (!soTela) som.post({ t: 'off', ch: CH_BATERIA, k: nota });
}

// ------------------------------------------------------------ metronomo
let metroTimer = 0, metroProx = 0, metroBat = 0;
function reiniciarMetro() { if (!E.metro.on) return; if (NATIVO) { window.Nativo.metro(true, bpm()); return; } clearInterval(metroTimer); metroProx = som.ctx.currentTime + 0.05; metroBat = 0; metroTimer = setInterval(agendarMetro, 25); }
function agendarMetro() {
  const ctx = som.ctx, passo = 60 / bpm();
  while (metroProx < ctx.currentTime + 0.12) { som.bip(metroProx, metroBat % 4 === 0); metroProx += passo; metroBat++; }
}
function alternarMetro() {
  E.metro.on = !E.metro.on;
  if (NATIVO) window.Nativo.metro(E.metro.on, bpm());
  else if (E.metro.on) reiniciarMetro(); else clearInterval(metroTimer);
  aviso('Metrônomo', E.metro.on ? bpm() + ' bpm' : 'desligado');
  desenhar(); pintar();
}
function setBpm(b) {
  b = Math.max(40, Math.min(240, Math.round(b)));
  E.params['Andamento'] = Math.round((b - 40) * 127 / 200);
  if (E.metro.on) reiniciarMetro();
  enviarKnobs(); salvar(); desenhar();
}

// ------------------------------------------------------------ gravacao (so no app): WAV de tudo o que sai, menos o metronomo
const grav = { on: false, ini: 0, timer: 0 };
const tempoGrav = () => { const s = Math.floor((performance.now() - grav.ini) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function alternarGravar() {
  if (!NATIVO) { aviso('Gravação', 'só no app do tablet'); return; }
  if (!grav.on) {
    let r = {};
    try { r = JSON.parse(window.Nativo.gravar()); } catch (e) {}
    if (!r.ok) { aviso('Não gravou', r.erro || 'erro', 5000); return; }
    grav.on = true; grav.ini = performance.now();
    grav.timer = setInterval(() => { $('b-gravar').textContent = '■ ' + tempoGrav(); }, 500);
    aviso('Gravando', 'REC de novo para parar');
  } else {
    let r = {};
    try { r = JSON.parse(window.Nativo.pararGravar()); } catch (e) {}
    grav.on = false; clearInterval(grav.timer);
    const seg = Math.round(r.segundos || 0);
    if (seg < 1) aviso('Gravação', 'curta demais, descartada', 3000);
    else aviso('Gravação salva', Math.floor(seg / 60) + ':' + String(seg % 60).padStart(2, '0') + ' em ' + (r.pasta || 'Música'), 6000);
  }
  desenhar(); pintar();
}

// ------------------------------------------------------------ teclado na tela (para tocar sem o controlador)
const vt = { aberto: false, base: 48, dedos: new Map(), contagem: new Map(), pedal: false };
const PRETAS = new Set([1, 3, 6, 8, 10]);
function vtTecla(k, v) {
  if (NATIVO) {
    const r = window.Nativo.tecla(0x90, k, v);
    if (r >= 1000) { window.nativoPonto(r - 1000); return; }
    apertadas.add(k); desenharAcorde();
  } else noteOn(k, v);
}
function vtSolta(k) {
  if (NATIVO) { window.Nativo.tecla(0x80, k, 0); apertadas.delete(k); desenharAcorde(); }
  else noteOff(k);
}
function vtPedal(on) {
  vt.pedal = on;
  if (NATIVO) window.Nativo.tecla(0xB0, 64, on ? 127 : 0); else setPedal(on);
  $('vt-pedal').classList.toggle('ligado', on);
}
function vtApertar(k, v) {
  const n = vt.contagem.get(k) || 0;
  vt.contagem.set(k, n + 1);
  if (n === 0) { vtTecla(k, v); const el = $('vt-teclas').querySelector(`[data-k="${k}"]`); if (el) el.classList.add('on'); }
}
function vtSoltar(k) {
  const n = (vt.contagem.get(k) || 0) - 1;
  if (n > 0) { vt.contagem.set(k, n); return; }
  vt.contagem.delete(k);
  vtSolta(k);
  const el = $('vt-teclas').querySelector(`[data-k="${k}"]`); if (el) el.classList.remove('on');
}
function vtSoltarTudo() { for (const k of [...vt.contagem.keys()]) { vt.contagem.set(k, 1); vtSoltar(k); } vt.dedos.clear(); }
function vtDesenharTeclas() {
  const area = $('vt-teclas');
  area.textContent = '';
  const brancas = [];
  for (let k = vt.base; k <= vt.base + 24; k++) if (!PRETAS.has(k % 12)) brancas.push(k);
  const w = 100 / brancas.length;
  brancas.forEach((k, i) => {
    const d = document.createElement('div'); d.className = 'b'; d.dataset.k = k;
    d.style.left = `calc(${i * w}% + 2px)`; d.style.width = `calc(${w}% - 4px)`;
    if (k % 12 === 0) { const sp = document.createElement('span'); sp.textContent = nomeNota(k); d.appendChild(sp); }
    area.appendChild(d);
    if (k < vt.base + 24 && PRETAS.has((k + 1) % 12)) {
      const p = document.createElement('div'); p.className = 'p'; p.dataset.k = k + 1;
      p.style.left = `calc(${(i + 1) * w - w * 0.3}%)`; p.style.width = `calc(${w * 0.6}%)`;
      area.appendChild(p);
    }
  });
  for (const k of vt.contagem.keys()) { const el = area.querySelector(`[data-k="${k}"]`); if (el) el.classList.add('on'); }
  $('vt-oit').textContent = nomeNota(vt.base) + '–' + nomeNota(vt.base + 24);
}
function vtTeclaEm(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el || !el.dataset || el.dataset.k === undefined) return null;
  const r = el.getBoundingClientRect();
  const f = Math.max(0, Math.min(1, (y - r.top) / r.height));
  return { k: +el.dataset.k, v: Math.round(45 + 82 * Math.min(1, f * 1.1)) };
}
function vtMontar() {
  const area = $('vt-teclas');
  area.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const t = vtTeclaEm(e.clientX, e.clientY);
    if (!t) return;
    vt.dedos.set(e.pointerId, t.k); vtApertar(t.k, t.v);
  });
  area.addEventListener('pointermove', (e) => {
    if (!vt.dedos.has(e.pointerId)) return;
    const t = vtTeclaEm(e.clientX, e.clientY), ant = vt.dedos.get(e.pointerId);
    if (!t || t.k === ant) return;
    vtSoltar(ant); vt.dedos.set(e.pointerId, t.k); vtApertar(t.k, t.v);
  });
  const fim = (e) => { const k = vt.dedos.get(e.pointerId); if (k === undefined) return; vt.dedos.delete(e.pointerId); vtSoltar(k); };
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) area.addEventListener(ev, fim);
  $('vt-oit-menos').onclick = () => { vtSoltarTudo(); vt.base = Math.max(24, vt.base - 12); vtDesenharTeclas(); salvar(); };
  $('vt-oit-mais').onclick = () => { vtSoltarTudo(); vt.base = Math.min(84, vt.base + 12); vtDesenharTeclas(); salvar(); };
  $('vt-pedal').onclick = () => vtPedal(!vt.pedal);
  $('vt-silencio').onclick = () => { vtSoltarTudo(); vtPedal(false); silencio(); };
  $('vt-fechar').onclick = () => abrirVirtual(false);
  $('vt-som-ant').onclick = () => vtTrocarSom(-1);
  $('vt-som-prox').onclick = () => vtTrocarSom(1);
  $('b-virtual').onclick = (e) => { e.stopPropagation(); abrirVirtual(true); };
}
function vtTrocarSom(d) {
  const vs = variacoes(E.sel);
  if (!vs.length) { aviso('Sem sons', 'toque em Sons e adicione'); return; }
  const p = E.parts[E.sel];
  let i = vs.findIndex((v) => mesmoSom(v, p.som));
  i = ((i < 0 ? (d > 0 ? -1 : 0) : i) + d + vs.length) % vs.length;
  p.pagina = Math.floor(i / 16);
  escolherVariacao(i);
}
function abrirVirtual(on) {
  if (!on) { vtSoltarTudo(); if (vt.pedal) vtPedal(false); }
  vt.aberto = on;
  if (on) { if (E.vtBase) vt.base = E.vtBase; vtDesenharTeclas(); }
  $('virtual').classList.toggle('aberto', on);
  desenhar();
}

// ------------------------------------------------------------ Launchkey (porta DAW)
function dawMidi(st, d1, d2) {
  const tipo = st & 0xF0, ch = st & 0x0F;
  if (tipo === 0xA0) return;
  if (ch === 9 && (tipo === 0x80 || tipo === 0x90)) { bater(d1, d2, tipo === 0x90 && d2 > 0, NATIVO); return; }   // pads no modo Drum
  if (tipo === 0x90 && ch === 0 && PAD_NOTES.includes(d1)) {
    if (d2 === 0) { if (E.aba === 'bateria') bater(DRUM_PAD_NOTES[PAD_NOTES.indexOf(d1)], 0, false, NATIVO); return; }
    padTocado(PAD_NOTES.indexOf(d1), d2, NATIVO); return;
  }
  if (tipo === 0x80 && PAD_NOTES.includes(d1)) { if (E.aba === 'bateria') bater(DRUM_PAD_NOTES[PAD_NOTES.indexOf(d1)], 0, false, NATIVO); return; }
  if (st === 0xBF && d1 >= 0x05 && d1 <= 0x0D) {
    const f = d1 - 0x05;
    if (f === 8) { setGeral(d2); aviso('Volume geral', String(d2), 1200, true); }
    else { const i = E.grupo * FAIXAS + f; setVolume(i, d2); aviso('Vol ' + FAMILIAS[i].curto, String(d2), 1200, true); }
    return;
  }
  if (st === 0xBF && d1 >= 0x15 && d1 <= 0x1C) { const nome = PAGINAS[E.paginaKnobs][d1 - 0x15]; if (nome) setParam(nome, d2); return; }
  if (st === 0xB6 && d1 === 0x1D) return;
  if (st !== 0xB0) return;
  if (d1 >= BTN.FADER0 && d1 <= BTN.FADER0 + 8) {
    const j = d1 - BTN.FADER0;
    if (j === 8) { if (d2) b9 = { segurando: true, usado: false }; else { const usado = b9.usado; b9 = { segurando: false, usado: false }; if (!usado) alternarDivisao(); } return; }
    const i = E.grupo * FAIXAS + j;
    if (d2) familiaApertou(i); else familiaSoltou(i);
    return;
  }
  let mem = BTN.MEM.indexOf(d1);
  if (mem >= 0 && b9.segurando) { b9.usado = true; mem += 4; }
  if (mem >= 0 && d2 === 0 && !memTimers.has(mem) && memTimers.has(mem + 4)) mem += 4;   // soltou o 9o antes
  if (mem >= 0) { if (d2) memApertou(mem, (f) => desenharMemProgresso(mem, f)); else { memSoltou(mem); desenharMemProgresso(mem, 0); } return; }
  if (!d2) return;
  if (d1 === BTN.TRACK_DIR) setGrupo(E.grupo + 1);
  else if (d1 === BTN.TRACK_ESQ) setGrupo(E.grupo - 1);
  else if (d1 === BTN.SCENE) silencio();
  else if (d1 === BTN.FUNCAO) setAba(E.aba === 'fundo' ? 'sons' : 'fundo');
  else if (d1 === BTN.PLAY) tocarFundo();
  else if (d1 === BTN.STOP) pararFundo();
  else if (d1 === BTN.METRO) alternarMetro();
  else if (d1 === BTN.REC) alternarGravar();
  else if (BTN.PAG.includes(d1)) { E.paginaKnobs = (E.paginaKnobs + 1) % PAGINAS.length; enviarKnobs(); aviso('Controles', 'página ' + (E.paginaKnobs + 1)); salvar(); desenhar(); }
  else if (d1 === BTN.PAD_CIMA) paginaPads(-1);
  else if (d1 === BTN.PAD_BAIXO) paginaPads(1);
}
function padTocado(i, vel, soTela) {
  if (E.aba === 'sons') escolherVariacao(E.parts[E.sel].pagina * 16 + i);
  else if (E.aba === 'fundo') padFundo(i);
  else bater(DRUM_PAD_NOTES[i], vel || 100, true, soTela);
}
function setAba(a) { E.aba = a; if (NATIVO) window.Nativo.aba(a); if (a === 'bateria') prepararBateria(); salvar(); desenhar(); pintar(); }

function enviarKnobs() {
  if (!lk) return;
  PAGINAS[E.paginaKnobs].forEach((nome, i) => lk.enviar([0xBF, 0x15 + i, nome ? E.params[nome] : 0]));
}
let tPintar = 0;
function pintar() {
  if (!lk || !lk.saiDaw || tPintar) return;
  tPintar = setTimeout(() => {
    tPintar = 0;
    const p = E.parts[E.sel], f = FAMILIAS[E.sel];
    const vs = E.aba === 'sons' ? variacoes(E.sel) : null;
    PAD_NOTES.forEach((nota, i) => {
      let c = COR.OFF;
      if (E.aba === 'sons') { const k = p.pagina * 16 + i; if (p.on && k < vs.length) c = mesmoSom(vs[k], p.som) ? COR.BRANCO : f.lk; }
      else if (E.aba === 'fundo') c = i < 12 ? (E.fundo.on && E.fundo.tom === i ? COR.BRANCO : COR.LARANJA) : (i - 12 < variacoes(4).length ? COR.ROXO : COR.OFF);
      else c = padBateu === i ? COR.BRANCO : COR.AMARELO;
      lk.enviar([0x90, nota, c]);
    });
    for (let j = 0; j < FAIXAS; j++) { const i = E.grupo * FAIXAS + j; lk.enviar([0xB0, BTN.FADER0 + j, E.parts[i].on ? FAMILIAS[i].lk : COR.OFF]); }
    lk.enviar([0xB0, BTN.FADER0 + 8, E.split.on ? COR.BRANCO : COR.OFF]);
    lk.enviar([0xB0, BTN.TRACK_DIR, COR.BRANCO]); lk.enviar([0xB0, BTN.TRACK_ESQ, COR.BRANCO]);
    lk.enviar([0xB0, BTN.FUNCAO, E.aba === 'fundo' ? COR.LARANJA : COR.OFF]);
    lk.enviar([0xB0, BTN.PLAY, E.fundo.on ? COR.VERDE : COR.OFF]);
    lk.enviar([0xB0, BTN.METRO, E.metro.on ? COR.BRANCO : COR.OFF]);
    lk.enviar([0xB0, BTN.REC, grav.on ? COR.VERMELHO : COR.OFF]);
    BTN.MEM.forEach((cc, n) => lk.enviar([0xB0, cc, E.memAtual === n ? COR.VERDE : E.memAtual === n + 4 ? COR.CIANO : (E.memorias[n] ? COR.BRANCO : COR.OFF)]));
  }, 30);
}

// ------------------------------------------------------------ visor
let avisoAte = 0, avisoTxt = null;
function aviso(l1, l2, ms = 1800, soTela = false) {
  avisoTxt = [l1, l2]; avisoAte = performance.now() + ms;
  if (lk && !soTela) lk.lcd(0x21, l1, l2);
  desenhar();
  setTimeout(desenhar, ms + 30);
}
function avisoSom() {
  const p = E.parts[E.sel];
  if (lk) lk.lcd(0x20, FAMILIAS[E.sel].nome, p.som ? nomeSom(p.som) : 'som de teste');
}

// ------------------------------------------------------------ tela
let pedidoDesenho = 0, alturaFader = 0;
function desenhar() { if (!pedidoDesenho) pedidoDesenho = requestAnimationFrame(() => { pedidoDesenho = 0; desenharAgora(); }); }
// linha de estado do visor: muda a cada medicao do motor, entao so troca o texto que mudou.
// (Redesenhar o painel inteiro a cada medicao fazia o tablet atrasar o som uns 50-90 ms depois:
// os blocos lentos dos diagnosticos caiam sempre nessa mesma fase.)
let estadoAnt = '';
function atualizarEstado() {
  const m = som.medidor, f = som.falhas();
  const partes = [
    ['Teclado', lk && lk.conectado ? 'conectado' : 'desconectado', !(lk && lk.conectado)],
    ['Vozes', m.vozes + ' (pico ' + m.picoVozes + ' de ' + E.maxVozes + ')', m.picoVozes >= E.maxVozes],
    ['Atraso', som.atrasoMs() + ' ms', false],
    ['Carga', (m.carga || 0) + '%', (m.carga || 0) > 70],
    f !== null ? ['Falhas', String(f), f > 0] : null,
    ['Memória', Math.round(som.mbUsados()) + ' MB', false],
    m.mudas ? ['Notas mudas', String(m.mudas), true] : null,
    grav.on ? ['Gravando', tempoGrav(), true] : null,
  ].filter(Boolean);
  const chave = partes.map((x) => x.join('|')).join('/');
  if (chave === estadoAnt) return;
  const el = $('v-estado');
  if (el.childElementCount !== partes.length + 1 || estadoAnt.split('/').map((x) => x.split('|')[0]).join() !== partes.map((x) => x[0]).join()) {
    el.textContent = '';
    for (const [nome] of partes) { const sp = document.createElement('span'); sp.append(nome + ' ', document.createElement('b')); el.appendChild(sp); }
    const dica = document.createElement('span'); dica.textContent = NATIVO ? '' : 'toque aqui se estalar'; el.appendChild(dica);
  }
  partes.forEach(([, val, ruim], k) => { const b = el.children[k].querySelector('b'); if (b.textContent !== val) b.textContent = val; b.classList.toggle('falta', !!ruim); });
  estadoAnt = chave;
}

function desenharAcorde() { $('v-acorde').textContent = nomeDoAcorde([...apertadas]); }

function montar() {
  const fx = $('faixas');
  for (let j = 0; j < 9; j++) {
    const geral = j === 8;
    const d = document.createElement('div'); d.className = 'faixa';
    d.innerHTML = `<button class="fader" aria-label="Volume"><div class="cursor"></div><span class="num"></span></button>
      <button class="fam" aria-label="${geral ? 'Dividir teclado' : 'Família'}"></button><span class="rot"></span>
      ${geral ? '<span></span>' : '<span class="tags"><button class="mao"></button><button class="tec"></button></span>'}`;
    fx.appendChild(d);
    const fader = d.querySelector('.fader');
    arrastarFader(fader, (v) => { if (geral) setGeral(v); else setVolume(E.grupo * FAIXAS + j, v); });
    const fam = d.querySelector('.fam');
    if (geral) fam.onclick = alternarDivisao;
    else {
      fam.addEventListener('pointerdown', (e) => { e.preventDefault(); fam.classList.add('segurando'); familiaApertou(E.grupo * FAIXAS + j); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) fam.addEventListener(ev, () => { fam.classList.remove('segurando'); familiaSoltou(E.grupo * FAIXAS + j); });
      d.querySelector('.mao').onclick = () => trocarMao(E.grupo * FAIXAS + j);
      d.querySelector('.tec').onclick = () => trocarTeclado(E.grupo * FAIXAS + j);
    }
  }
  const kn = $('knobs');
  for (let i = 0; i < 8; i++) {
    const b = document.createElement('button'); b.className = 'knob';
    b.innerHTML = '<span class="disco"><i></i></span><span class="nome"></span><span class="val"></span>';
    kn.appendChild(b);
    arrastarKnob(b, i);
  }
  const pads = $('pads');
  for (let i = 0; i < 16; i++) {
    const b = document.createElement('button'); b.className = 'pad';
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); padTocado(i, 100, false); });
    b.addEventListener('pointerup', () => { if (E.aba === 'bateria') bater(DRUM_PAD_NOTES[i], 0, false); });
    pads.appendChild(b);
  }
  $('g-ant').onclick = () => setGrupo(E.grupo - 1);
  $('g-prox').onclick = () => setGrupo(E.grupo + 1);
  $('k-pag').onclick = () => { E.paginaKnobs = (E.paginaKnobs + 1) % PAGINAS.length; enviarKnobs(); salvar(); desenhar(); };
  document.querySelectorAll('#abas [data-aba]').forEach((b) => { b.onclick = () => setAba(b.dataset.aba); });
  $('p-cima').onclick = () => paginaPads(-1);
  $('p-baixo').onclick = () => paginaPads(1);
  $('b-silencio').onclick = silencio;
  $('b-fundo').onclick = () => (E.fundo.on ? pararFundo() : tocarFundo());
  $('b-dividir').onclick = alternarDivisao;
  $('b-ponto').onclick = () => { esperandoPonto = !esperandoPonto; if (NATIVO) window.Nativo.esperarPonto(esperandoPonto); aviso('Ponto de divisão', esperandoPonto ? 'toque a tecla no teclado' : 'cancelado', esperandoPonto ? 15000 : 1500); desenhar(); };
  $('b-metro').onclick = alternarMetro;
  $('b-gravar').onclick = alternarGravar;
  $('bpm').addEventListener('change', (e) => setBpm(+e.target.value || 120));
  document.querySelectorAll('.mem').forEach((b) => {
    const n = +b.dataset.m;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); memApertou(n, (f) => desenharMemProgresso(n, f)); });
    b.addEventListener('pointerup', () => { memSoltou(n); desenharMemProgresso(n, 0); });
    b.addEventListener('pointercancel', () => { memSoltou(n, true); desenharMemProgresso(n, 0); });
  });
  $('b-sons').onclick = abrirSons;
  vtMontar();
  $('visor').addEventListener('click', NATIVO ? mostrarMedidas : salvarDiagnostico);
  $('b-config').onclick = abrirConfig;
  document.querySelectorAll('[data-fechar]').forEach((b) => { b.onclick = () => b.closest('.janela').classList.remove('aberta'); });
  document.querySelectorAll('.janela').forEach((j) => j.addEventListener('pointerdown', (e) => { if (e.target === j) j.classList.remove('aberta'); }));
  $('js-add').onchange = adicionarArquivos;
  if (NATIVO) {
    $('js-add-arq').onclick = () => { $('js-progresso').textContent = 'Escolha os arquivos SF2…'; window.Nativo.escolherArquivos(); };
    $('js-add-pasta').onclick = () => { $('js-progresso').textContent = 'Escolha a pasta com os sons e toque em "Usar esta pasta". O Android não deixa escolher a pasta Download inteira: escolha uma pasta dentro dela.'; window.Nativo.escolherPasta(); };
    $('jc-buffer').onchange = (e) => { E.nativo.buffer = e.target.value; aplicarNativo(); salvar(); };
    $('jc-reverb').onchange = (e) => { E.nativo.reverb = +e.target.value; aplicarNativo(); salvar(); };
    $('jc-calculo').onchange = (e) => { E.nativo.calculo = +e.target.value; aplicarNativo(); salvar(); };
    $('jc-nucleos').onchange = (e) => { E.nativo.nucleos = e.target.value === '1'; aplicarNativo(); salvar(); };
    $('jc-zerar').onclick = () => { window.Nativo.zerar(); setTimeout(desenharConfig, 300); };
    $('jc-saida').onchange = (e) => { E.nativo.saida = +e.target.value; aplicarNativo(); salvar(); aviso('Saída de som', e.target.selectedOptions[0].textContent); setTimeout(desenharConfig, 1200); };
    $('jc-bip').onclick = () => { window.Nativo.bip(); setTimeout(desenharConfig, 600); };
  }
  $('jc-reconectar').onclick = async () => { try { await lk.conectar(); } catch (e) {} desenharConfig(); };
  $('jc-latencia').onchange = (e) => { E.latencia = e.target.value; salvarJa(); aviso('Atraso do som', 'vale ao abrir de novo'); };
  $('jc-vozes').onchange = (e) => { E.maxVozes = +e.target.value; som.post({ t: 'max', v: E.maxVozes }); salvar(); desenhar(); };
  $('jc-pedal').onchange = (e) => { setPedal(false); E.pedalModo = e.target.value; salvar(); };
  $('jc-permanente').onclick = async () => { await bib.pedirPermanente(); desenharConfig(); };
  $('jc-testar').onclick = () => {
    if (NATIVO) window.Nativo.testar(60); else { noteOn(60, 100); setTimeout(() => noteOff(60), 600); }
    setTimeout(desenharConfig, 900);
  };
  addEventListener('resize', escalar); escalar();
}
function escalar() {
  alturaFader = 0;
  const s = Math.min(innerWidth / 1280, innerHeight / 800);
  $('palco').style.transform = `translate(-50%,-50%) scale(${s})`;
}
function arrastarFader(el, mudou) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('mexendo');
    const mover = (ev) => {
      const r = el.getBoundingClientRect(), pad = 14 * (r.height / el.offsetHeight);
      const f = 1 - (ev.clientY - r.top - pad) / (r.height - 2 * pad);
      mudou(Math.max(0, Math.min(1, f)) * 127);
    };
    mover(e);
    el.onpointermove = mover;
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; el.classList.remove('mexendo'); };
  });
}
function arrastarKnob(el, i) {
  el.addEventListener('pointerdown', (e) => {
    const nome = PAGINAS[E.paginaKnobs][i];
    if (!nome) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, v0 = E.params[nome];
    el.onpointermove = (ev) => setParam(nome, v0 + (y0 - ev.clientY) * 0.6, true);
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
  });
}
function desenharMemProgresso(n, f) { const i = document.querySelectorAll('.mem i')[n]; if (i) i.style.width = (f * 100) + '%'; }

function desenharAgora() {
  // visor
  const p = E.parts[E.sel], fam = FAMILIAS[E.sel];
  let l1, l2;
  const lig = E.parts.some((q) => q.on);
  if (avisoTxt && performance.now() < avisoAte) [l1, l2] = avisoTxt;
  else if (!lig) { l1 = 'Nenhuma família ligada'; l2 = 'Ligue uma família'; }
  else {
    l1 = fam.nome + (E.split.on ? { dir: ', mão direita', esq: ', mão esquerda', ambas: ', duas mãos' }[p.mao] : '');
    l2 = carregandoParte.has(E.sel) ? 'Carregando…' : (p.som ? nomeSom(p.som) : (NATIVO ? 'Sem som: toque em Sons e adicione' : 'Som de teste (adicione sons)'));
  }
  $('v-familia').textContent = l1; $('v-som').textContent = l2;
  $('b-virtual').hidden = !!(lk && lk.conectado) && !vt.aberto;
  if (vt.aberto) {
    const ligadas = E.parts.map((q, i) => q.on ? FAMILIAS[i].curto : null).filter(Boolean);
    $('vt-fam').textContent = ligadas.length ? ligadas.join(' + ') : 'Nenhuma família ligada';
    $('vt-som').textContent = l2;
  }
  atualizarEstado();
  // mixer
  $('g-nome').textContent = 'Grupo ' + (E.grupo + 1) + ' de 2';
  document.querySelectorAll('.faixa').forEach((d, j) => {
    const geral = j === 8, i = E.grupo * FAIXAS + j;
    const v = geral ? E.geral : E.parts[i].vol;
    const fader = d.querySelector('.fader'), cur = fader.querySelector('.cursor');
    const h = alturaFader || (alturaFader = fader.offsetHeight || 300);
    cur.style.top = (14 + (1 - v / 127) * (h - 28)) + 'px';
    fader.querySelector('.num').textContent = v;
    const b = d.querySelector('.fam');
    if (geral) {
      d.querySelector('.rot').textContent = 'Geral';
      b.style.setProperty('--cor', '#ece5d3'); b.classList.toggle('ligada', E.split.on); b.title = 'Dividir teclado';
      d.classList.add('ligada');
    } else {
      const q = E.parts[i], f = FAMILIAS[i];
      d.querySelector('.rot').textContent = f.curto;
      b.style.setProperty('--cor', f.cor);
      b.classList.toggle('ligada', q.on); b.classList.toggle('sel', i === E.sel && q.on);
      d.classList.toggle('ligada', q.on);
      const mao = d.querySelector('.mao');
      mao.style.visibility = E.split.on && q.on ? 'visible' : 'hidden';
      mao.textContent = { dir: 'dir.', esq: 'esq.', ambas: 'ambas' }[q.mao];
      mao.style.display = E.split.on ? '' : 'none';
      const tec = d.querySelector('.tec');
      tec.style.display = doisTeclados() && q.on ? '' : 'none';
      tec.textContent = { '1': 'T1', '2': 'T2', ambos: 'T1+2' }[q.tec || 'ambos'];
    }
  });
  // knobs
  $('k-pag').textContent = 'página ' + (E.paginaKnobs + 1) + ' de ' + PAGINAS.length + ' ▸';
  document.querySelectorAll('.knob').forEach((b, i) => {
    const nome = PAGINAS[E.paginaKnobs][i];
    b.classList.toggle('vazio', !nome);
    if (!nome) return;
    const v = E.params[nome];
    b.querySelector('i').style.transform = `rotate(${-135 + v / 127 * 270}deg)`;
    b.querySelector('.nome').textContent = nome; b.querySelector('.val').textContent = valorParam(nome, v);
  });
  // abas e pads
  document.querySelectorAll('#abas [data-aba]').forEach((b) => b.classList.toggle('ligado', b.dataset.aba === E.aba));
  const pads = document.querySelectorAll('.pad');
  const rod = $('pads-rodape');
  if (E.aba === 'sons') {
    const vs = variacoes(E.sel), pag = p.pagina, nPag = Math.max(1, Math.ceil(vs.length / 16));
    $('pads-titulo').textContent = fam.nome + (vs.length ? ' · página ' + (pag + 1) + ' de ' + nPag : ' · sem sons: toque em Sons para adicionar');
    pads.forEach((b, i) => {
      const k = pag * 16 + i, v = vs[k];
      b.textContent = v ? v.nome : '';
      b.className = 'pad' + (v ? '' : ' vazio') + (v && mesmoSom(v, p.som) ? ' sel' : '');
      b.style.background = v ? escurecer(fam.cor) : '';
    });
    rod.classList.remove('visivel'); $('pads-area').classList.remove('com-rodape');
  } else if (E.aba === 'fundo') {
    const vs = variacoes(4), atual = fundoSom();
    $('pads-titulo').textContent = 'Fundo: toque o tom; os 4 últimos escolhem o som (família Pads)';
    pads.forEach((b, i) => {
      if (i < 12) { b.textContent = TONS[i]; b.className = 'pad' + (E.fundo.on && E.fundo.tom === i ? ' sel' : ''); b.style.background = '#7a4a12'; }
      else { const v = vs[i - 12]; b.textContent = v ? v.nome : ''; b.className = 'pad' + (v ? '' : ' vazio') + (v && mesmoSom(v, atual) ? ' sel' : ''); b.style.background = v ? '#4b3a7a' : ''; }
    });
    rodape('Volume do fundo', 'Vol fundo', vs, atual, (s) => { E.fundo.som = s; if (E.fundo.on) tocarFundo(); salvar(); desenhar(); pintar(); });
  } else {
    const vs = variacoes('bateria'), atual = bateriaSom();
    $('pads-titulo').textContent = vs.length ? 'Bateria' : 'Bateria · sem kit: em Sons, marque um arquivo como Bateria';
    pads.forEach((b, i) => { b.textContent = DRUM_NOMES[i]; b.className = 'pad' + (padBateu === i ? ' bate' : ''); b.style.background = '#6b5a12'; });
    rodape('Volume da bateria', 'Vol bateria', vs, atual, (s) => { E.bateria.som = s; bateriaPronta = null; prepararBateria(); salvar(); desenhar(); });
  }
  // base
  document.querySelectorAll('.mem').forEach((b, n) => { b.classList.toggle('tem', !!E.memorias[n]); b.classList.toggle('atual', E.memAtual === n); });
  $('b-dividir').classList.toggle('ligado', E.split.on);
  $('b-ponto').textContent = esperandoPonto ? 'Tecla…' : nomeNota(E.split.ponto);
  $('b-ponto').classList.toggle('ligado', esperandoPonto);
  $('b-metro').classList.toggle('ligado', E.metro.on);
  $('b-gravar').classList.toggle('gravando', grav.on);
  if (!grav.on) $('b-gravar').textContent = '● Gravar';
  if (document.activeElement !== $('bpm')) $('bpm').value = bpm();
  $('b-fundo').classList.toggle('ligado', E.fundo.on);
  $('b-fundo').textContent = E.fundo.on ? '■ Fundo em ' + TONS[E.fundo.tom] : '▶ Fundo';
  $('dica').textContent = esperandoPonto ? 'Toque no teclado a tecla onde começa a mão direita.'
    : (E.split.on ? 'Dividido em ' + nomeNota(E.split.ponto) + '. A etiqueta embaixo da família escolhe o lado.' : 'Memória: toque chama, 3 s grava, 10 s apaga.');
}
function rodape(titulo, param, vs, atual, escolher) {
  const rod = $('pads-rodape');
  rod.classList.add('visivel'); $('pads-area').classList.add('com-rodape');
  const chave = titulo + '|' + vs.map((v) => v.arq + v.t).join(',') + '|' + (atual ? atual.arq + atual.t : '');
  if (rod.dataset.chave !== chave) {
    rod.dataset.chave = chave;
    rod.innerHTML = `<span>${titulo}</span><input type="range" min="0" max="127"><select aria-label="Som"></select>`;
    const sel = rod.querySelector('select');
    if (!vs.length) sel.innerHTML = '<option>sem sons</option>';
    vs.forEach((v, k) => { const o = document.createElement('option'); o.value = k; o.textContent = v.nome; if (mesmoSom(v, atual)) o.selected = true; sel.appendChild(o); });
    sel.onchange = () => { const v = vs[+sel.value]; if (v) escolher({ arq: v.arq, t: v.t }); };
    const r = rod.querySelector('input');
    r.oninput = () => setParam(param, +r.value, true);
  }
  const r = rod.querySelector('input');
  if (document.activeElement !== r) r.value = E.params[param];
}
function escurecer(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, f = 0.55;
  return `rgb(${r * f | 0},${g * f | 0},${b * f | 0})`;
}

// ------------------------------------------------------------ janela de sons
async function abrirSons() { $('j-sons').classList.add('aberta'); await desenharSons(); }
const NOMES_FAM = (f) => f === 'bateria' ? 'Bateria' : f === null ? 'efeitos de fora' : (FAMILIAS[f] ? FAMILIAS[f].curto : '?');
async function desenharSonsNativo() {
  const lista = $('js-lista');
  if (!bib.arquivos.length) lista.innerHTML = '<div class="vazio-lista">Nenhum som ainda. Toque em "Adicionar pasta inteira" e escolha a pasta onde estão os seus SF2 (pode ter subpastas). Os sons vão sozinhos para as famílias, pelo nome das pastas e dos sons.</div>';
  else {
    lista.innerHTML = '';
    for (const a of bib.arquivos) {
      const erro = bib.erros.get(a.nome), sf = bib.sf.get(a.nome);
      const d = document.createElement('div'); d.className = 'arq';
      d.innerHTML = `<div><div class="nome"></div><small></small></div><select aria-label="Família"></select><button class="botao">Tirar</button>`;
      d.querySelector('.nome').textContent = a.nome;
      const sm = d.querySelector('small');
      if (erro) { sm.textContent = erro; sm.className = 'erro'; }
      else {
        const res = bib.resumo(a.nome).map(([f, n]) => NOMES_FAM(f) + (sf.timbres.length > 1 ? ' ' + n : '')).join(', ');
        sm.textContent = `${a.pasta ? a.pasta + ' · ' : ''}${a.mb.toFixed(a.mb < 10 ? 1 : 0)} MB · ${sf.timbres.length} som(ns): ${res}`;
      }
      const sel = d.querySelector('select');
      const oa = document.createElement('option'); oa.value = 'auto'; oa.textContent = 'Automático'; sel.appendChild(oa);
      FAMILIAS.forEach((f, i) => { const o = document.createElement('option'); o.value = i; o.textContent = f.nome; sel.appendChild(o); });
      const ob = document.createElement('option'); ob.value = 'bateria'; ob.textContent = 'Bateria (kits)'; sel.appendChild(ob);
      const esc = bib.familia[a.nome];
      sel.value = esc === undefined ? 'auto' : String(esc);
      sel.disabled = !!erro;
      sel.onchange = () => { bib.setFamilia(a.nome, sel.value === 'auto' || sel.value === 'bateria' ? sel.value : +sel.value); desenharSonsNativo(); desenhar(); pintar(); };
      d.querySelector('button').onclick = async () => {
        som.tirar(a.nome);
        E.parts.forEach((p, i) => { if (p.som && p.som.arq === a.nome) { p.som = null; if (p.on) aplicarParte(i); } });
        await bib.apagar(a.nome);
      };
      lista.appendChild(d);
    }
  }
  const e = await bib.espaco();
  $('js-espaco').textContent = `${bib.arquivos.length} arquivo(s), ${Math.round(e.usado)} MB · na memória agora: ${Math.round(som.mbUsados())} MB de ${som.limiteMb} MB`;
}
async function desenharSons() {
  if (NATIVO) return desenharSonsNativo();
  const lista = $('js-lista');
  if (!bib.arquivos.length) lista.innerHTML = '<div class="vazio-lista">Nenhum som guardado ainda. Toque em "Adicionar arquivos SF2" e escolha os arquivos no tablet.</div>';
  else {
    lista.innerHTML = '';
    for (const a of bib.arquivos) {
      const sf = bib.sf.get(a.nome), erro = bib.erros.get(a.nome);
      const d = document.createElement('div'); d.className = 'arq';
      d.innerHTML = `<div><div class="nome"></div><small></small></div><select aria-label="Família"></select><button class="botao">Apagar</button>`;
      d.querySelector('.nome').textContent = a.nome;
      const sm = d.querySelector('small');
      sm.textContent = erro ? erro : `${a.mb.toFixed(a.mb < 10 ? 1 : 0)} MB · ${sf ? sf.timbres.length : 0} som(ns)`;
      if (erro) sm.className = 'erro';
      const sel = d.querySelector('select');
      FAMILIAS.forEach((f, i) => { const o = document.createElement('option'); o.value = i; o.textContent = f.nome; sel.appendChild(o); });
      const ob = document.createElement('option'); ob.value = 'bateria'; ob.textContent = 'Bateria (kits)'; sel.appendChild(ob);
      sel.value = String(bib.familia[a.nome]);
      sel.onchange = () => { bib.setFamilia(a.nome, sel.value === 'bateria' ? 'bateria' : +sel.value); desenhar(); pintar(); };
      sel.disabled = !!erro;
      d.querySelector('button').onclick = async () => {
        som.tirar(a.nome);
        E.parts.forEach((p, i) => { if (p.som && p.som.arq === a.nome) { p.som = null; aplicarParte(i); } });
        await bib.apagar(a.nome); await bib.atualizar(); salvar(); desenharSons(); desenhar();
      };
      lista.appendChild(d);
    }
  }
  const e = await bib.espaco();
  $('js-espaco').textContent = `Usado ${Math.round(e.usado)} MB de ${Math.round(e.total)} MB` + (e.permanente ? '' : ' · ainda não garantido (veja Configurações)');
}
async function adicionarArquivos(ev) {
  const files = [...ev.target.files]; ev.target.value = '';
  bib.pedirPermanente();
  for (const f of files) {
    if (!/\.sf2$/i.test(f.name)) { aviso('Só arquivos SF2', f.name, 3000); continue; }
    try {
      await bib.importar(f, (x) => aviso('Guardando ' + Math.round(x * 100) + '%', f.name, 5000, true));
      aviso('Guardado', f.name);
    } catch (e) { aviso('Não guardou', f.name, 4000); console.error(e); }
  }
  await bib.atualizar();
  E.parts.forEach((p, i) => { if (p.on && !p.som && variacoes(i).length) aplicarParte(i); });
  desenharSons(); desenhar(); pintar();
}

if (NATIVO) {
  aoEvento(async (e) => {
    if (e.tipo === 'progresso') { $('js-progresso').textContent = e.texto; aviso('Sons', e.texto, 4000, true); }
    else if (e.tipo === 'biblioteca') {
      await bib.atualizar();
      if (e.novos) aviso('Sons', e.novos + ' arquivo(s) novo(s)', 3000);
      $('js-progresso').textContent = e.novos ? e.novos + ' arquivo(s) novo(s). Confira as famílias abaixo.' : '';
      E.parts.forEach((p, i) => {
        if (p.som && !bib.sf.has(p.som.arq)) p.som = null;
        if (p.on && !p.som && variacoes(i).length) aplicarParte(i);
      });
      bateriaPronta = null;
      if ($('j-sons').classList.contains('aberta')) desenharSons();
      salvar(); desenhar(); pintar();
    }
  });
  window.nativoVoltar = () => { document.querySelectorAll('.janela.aberta').forEach((j) => j.classList.remove('aberta')); };
}
function aplicarNativo() {
  if (!NATIVO) return;
  const n = E.nativo, N = window.Nativo;
  if (n.buffer === 'auto') N.automatico(true); else N.buffer(+n.buffer || 2);
  N.modoReverb(n.reverb === 1 ? 1 : 2);
  N.qualidade(n.calculo === 1 ? 1 : 4);
  N.nucleos(n.nucleos !== false);
  N.saida(typeof n.saida === 'number' ? n.saida : -1);
}
function mostrarMedidas() {
  const i = som.info || {};
  aviso('Atraso ' + Math.round(i.atraso || 0) + ' ms · falhas ' + (i.falhasDesde || 0), 'carga ' + Math.round(i.carga || 0) + '% · pior ' + Math.round(i.picoPior || 0) + '% com ' + (i.vozesNoPico || 0) + ' vozes', 4000, true);
}

// ------------------------------------------------------------ configuracoes
let convite = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); convite = e; const b = $('jc-instalar'); if (b) b.hidden = false; });
async function abrirConfig() { $('j-config').classList.add('aberta'); await desenharConfig(); }
async function desenharConfig() {
  $('jc-teclado').textContent = lk ? lk.descricao() + (lk.sysex ? '' : ' · sem permissão para o visor do teclado') : 'Teclado não iniciado';
  const ligadas = E.parts.map((p, i) => p.on ? FAMILIAS[i].curto + (p.som ? '' : ' (som de teste)') + (carregandoParte.has(i) ? ' (carregando)' : '') : null).filter(Boolean);
  const m = som.medidor;
  $('jc-som').textContent = `Som ${som.ctx ? som.ctx.state : 'desligado'}${som.relatos ? '' : ' (motor sem resposta)'} · ${som.ctx ? som.ctx.sampleRate : 0} Hz · famílias ligadas: ${ligadas.join(', ') || 'nenhuma'} · vozes agora ${m.vozes}, pico ${m.picoVozes} · bloco mais lento ${m.blocoMax || 0} ms (o limite é ${som.ctx ? (128 / som.ctx.sampleRate * 1000).toFixed(1) : '-'} ms) · arquivos na memória: ${[...som.bancos.keys()].join(', ') || 'nenhum'}${m.mudas ? ` · notas mudas: ${m.mudas} (última: família ${FAMILIAS[m.ultimaMuda[0]] ? FAMILIAS[m.ultimaMuda[0]].curto : m.ultimaMuda[0]}, tecla ${nomeNota(m.ultimaMuda[1])}, força ${m.ultimaMuda[2]}: ${m.ultimaMuda[3]})` : ''}`;
  $('jc-latencia').value = E.latencia; $('jc-vozes').value = String(E.maxVozes); $('jc-pedal').value = E.pedalModo;
  if (NATIVO) {
    const i = som.info || {}, m = som.memoria || {};
    const CAM = ['exclusiva', 'compartilhada', 'compatível (OpenSL ES)'];
    $('jc-som').textContent = `Saída ${CAM[i.caminho] || '?'}${i.modoSaida < 0 ? ' (automático)' : ''} · ${i.chamadas || 0} pedidos de som do celular · ${i.taxa || 0} Hz · ${i.api || ''}${i.exclusivo ? ', exclusivo' : ''} · buffer ${i.buffer || 0} (${i.bufferMs || 0} ms${i.auto ? ', automático' : ''}) · atraso ${i.atraso || 0} ms · vozes agora ${i.vozes || 0} · arquivos na memória: ${[...som.bancos.keys()].join(', ') || 'nenhum'}`;
    $('jc-medidas').textContent = `Falhas desde o último Zerar: ${i.falhasDesde || 0} · carga média ${Math.round(i.carga || 0)}% · pior chamada ${Math.round(i.picoPior || 0)}% do tempo (${i.picoMs || 0} ms, com ${i.vozesNoPico || 0} vozes) · máximo de vozes ${i.picoVozes || 0} · núcleo ${i.nucleo} a ${i.ghz} GHz (rápidos: ${i.rapidos || '?'}) · ${m.aparelho || ''} · memória ${m.total || '?'} MB`;
    $('jc-buffer').value = String(E.nativo.buffer); $('jc-reverb').value = String(E.nativo.reverb);
    $('jc-calculo').value = String(E.nativo.calculo); $('jc-nucleos').value = E.nativo.nucleos === false ? '0' : '1';
    $('jc-saida').value = String(typeof E.nativo.saida === 'number' ? E.nativo.saida : -1);
    $('jc-versao').textContent = 'Synth Tablet ' + VERSAO;
    return;
  }
  const e = await bib.espaco();
  $('jc-guardar').textContent = e.permanente ? 'Garantido: o Android não apaga os sons sozinho.' : 'Ainda não garantido: se faltar espaço, o Android pode apagar os sons. Instalar como app costuma resolver.';
  $('jc-permanente').hidden = e.permanente;
  const cx = som.ctx;
  $('jc-versao').textContent = 'Synth Tablet ' + VERSAO + (cx ? ` · ${cx.sampleRate} Hz · atraso ${Math.round((cx.baseLatency || 0) * 1000)} + ${Math.round((cx.outputLatency || 0) * 1000)} ms (modo ${E.latencia})` : '');
  $('jc-instalar').onclick = async () => { if (convite) { convite.prompt(); convite = null; $('jc-instalar').hidden = true; } };
}

// ------------------------------------------------------------ diagnostico (toque no visor ao ouvir um estalo)
const registroMidi = [], registroFalhas = [];
function registrar(porta, st, d1, d2) {
  if (registroMidi.length > 4000) registroMidi.splice(0, 1000);
  registroMidi.push([som.ctx ? Math.round(som.ctx.currentTime * som.ctx.sampleRate) : 0, porta, st, d1, d2]);
}
setInterval(() => {
  if (!som.ctx) return;
  const f = som.falhas();
  if (registroFalhas.length > 400) registroFalhas.splice(0, 100);
  registroFalhas.push([Math.round(som.ctx.currentTime * som.ctx.sampleRate), f, som.medidor.carga || 0, som.medidor.vozes || 0]);
}, 250);
let salvandoDiag = false;
async function salvarDiagnostico() {
  if (salvandoDiag || !som.ctx) return;
  salvandoDiag = true;
  aviso('Diagnóstico', 'salvando os últimos 30 s…', 4000);
  try {
    const d = await som.pedirDiagnostico();
    const info = {
      versao: VERSAO, quando: new Date().toISOString(), navegador: navigator.userAgent, taxa: som.ctx.sampleRate,
      atraso: { base: som.ctx.baseLatency, saida: som.ctx.outputLatency, modo: E.latencia },
      fimFrame: d.fimFrame, mudas: d.mudas, notas: d.notas, midi: registroMidi, falhas: registroFalhas,
      blocoMs: Array.from(d.ms, (x) => Math.round(x * 100) / 100), blocoVozes: Array.from(d.vz),
      estado: { parts: E.parts, params: E.params, maxVozes: E.maxVozes, pedalModo: E.pedalModo, split: E.split },
      arquivos: bib.arquivos, teclado: lk ? lk.descricao() : '',
    };
    const blob = wav(d.L, d.R, som.ctx.sampleRate, JSON.stringify(info));
    const nome = 'diagnostico-' + new Date().toTimeString().slice(0, 8).replace(/:/g, '-') + '.wav';
    const arq = new File([blob], nome, { type: 'audio/wav' });
    // vai direto para a pasta Downloads do tablet (o compartilhar abria uma conversa nova no Claude)
    const a = document.createElement('a'); a.href = URL.createObjectURL(arq); a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    aviso('Salvo em Downloads', nome, 5000);
  } catch (e) { aviso('Diagnóstico', 'não salvou: ' + (e.message || e), 4000); }
  salvandoDiag = false;
}
function wav(L, R, taxa, texto) {
  const n = L.length, dados = n * 4;
  const extra = new TextEncoder().encode(texto), extraLen = extra.length + (extra.length & 1);
  const buf = new ArrayBuffer(44 + dados + 8 + extraLen), v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, taxa, true); v.setUint32(28, taxa * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dados, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), true);
    v.setInt16(o + 2, Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), true);
    o += 4;
  }
  str(o, 'diag'); v.setUint32(o + 4, extra.length, true);
  new Uint8Array(buf, o + 8, extra.length).set(extra);
  return new Blob([buf], { type: 'audio/wav' });
}

// ------------------------------------------------------------ inicio
async function comecar() {
  $('comecar').disabled = true; $('ab-texto').textContent = 'Ligando o som…';
  carregarEstado();
  sincronizar();
  try { await som.iniciar(E.latencia); }
  catch (e) { $('ab-texto').innerHTML = '<span class="erro">Não consegui ligar o som: ' + (e.message || e) + '</span>'; $('comecar').disabled = false; return; }
  som.aoMedir = () => atualizarEstado();
  try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {}
  lk = new (NATIVO ? LaunchkeyNativo : Launchkey)({ tecla: (a, b, c) => { registrar('T', a, b, c); teclaMidi(a, b, c); }, daw: (a, b, c) => { registrar('D', a, b, c); dawMidi(a, b, c); }, mudou: (setup) => { if (setup) { enviarKnobs(); avisoSom(); } avisoTeclado2(); pintar(); desenhar(); } });
  $('ab-texto').textContent = 'Procurando o teclado…';
  try { await lk.conectar(); } catch (e) { console.warn(e); }
  // os sons guardados abrem em segundo plano: o painel nunca fica preso nesta tela
  $('ab-texto').textContent = 'Abrindo os sons guardados…';
  const abrindo = bib.atualizar((t) => { $('ab-texto').textContent = t; aviso('Sons', t, 4000, true); })
    .catch((e) => { console.warn(e); aviso('Sons', 'não abriram: ' + (e.message || e), 6000); });
  await Promise.race([abrindo, new Promise((r) => setTimeout(r, 6000))]);
  montar();
  aplicarNativo();
  aplicarTudo();
  if (NATIVO) window.Nativo.aba(E.aba);
  $('abertura').style.display = 'none';
  if (!NATIVO) for (let i = 0; i < NP; i++) som.post({ t: 'timbre', ch: i, id: 0, regs: null });   // som de teste ate o arquivo abrir
  enviarKnobs(); avisoSom(); pintar(); desenhar();
  await abrindo;
  for (let i = 0; i < NP; i++) if (E.parts[i].on) await aplicarParte(i);
  if (NATIVO && bateriaSom()) await prepararBateria();
  if (!(lk && lk.conectado)) aviso('Nenhum controlador conectado', 'toque em Teclado na tela', 6000, true);
  avisoSom(); pintar(); desenhar();
  addEventListener('pagehide', () => { if (lk) lk.desligarDaw(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && som.ctx) som.ctx.resume(); });
}
$('comecar').onclick = comecar;
if (NATIVO) { document.documentElement.classList.add('nativo'); $('ab-texto').textContent = 'Ligando o som…'; comecar(); }
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
window.__synth = { E, som, bib, teclaMidi, dawMidi, variacoes };   // para testes
