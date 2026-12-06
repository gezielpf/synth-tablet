import { abrirSf2 } from './sf2.js';
const VERSAO = 't0.1';
const $ = (id) => document.getElementById(id);
$('versao').textContent = 'versão ' + VERSAO;
const R = { versao: VERSAO };            // dados para o resultado
let ctx = null, motor = null, proxBanco = 1, bancoAtual = null, sfAtual = null;

function luz(id, estado) { $(id).className = 'luz ' + (estado || ''); }
function erro(el, e) { $(el).classList.add('erro'); $(el).textContent = 'Erro: ' + (e && e.message ? e.message : e); }
function mb(n) { return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; }

// ---------- 1. som ----------
async function ligarSom() {
  if (ctx) { await ctx.resume(); return; }
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('motor.js');
    motor = new AudioWorkletNode(ctx, 'motor', { numberOfInputs: 0, outputChannelCount: [2] });
    motor.connect(ctx.destination);
    motor.port.onmessage = (e) => { $('nivel').style.width = Math.min(100, e.data.pico * 100) + '%'; R.vozes = Math.max(R.vozes || 0, e.data.vozes); };
    motor.port.postMessage({ t: 'geral', v: $('geral').value / 100 });
    await ctx.resume();
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {}
    mostrarSom(); setInterval(mostrarSom, 2000);
    luz('luzSom', 'ok'); $('btSom').textContent = 'Som ligado';
  } catch (e) { luz('luzSom', 'erro'); erro('visSom', e); R.som = 'ERRO ' + e; resultado(); }
}
function mostrarSom() {
  const b = (ctx.baseLatency || 0) * 1000, o = (ctx.outputLatency || 0) * 1000;
  R.som = `taxa ${ctx.sampleRate} Hz, atraso interno ${b.toFixed(1)} ms, atraso da saida ${o.toFixed(1)} ms, estado ${ctx.state}`;
  $('visSom').textContent = `Som ligado, ${ctx.sampleRate} Hz\nAtraso do som neste tablet: cerca de ${(b + o).toFixed(0)} ms` + (o ? '' : ' (o tablet não informou o atraso da saída)');
  resultado();
}
function nota(on, k, v, ch = 0) { if (motor) motor.port.postMessage({ t: on ? 'on' : 'off', ch, k, v }); }
$('btSom').onclick = ligarSom;
$('btSilencio').onclick = () => motor && motor.port.postMessage({ t: 'panico' });
$('geral').oninput = (e) => motor && motor.port.postMessage({ t: 'geral', v: e.target.value / 100 });
[['Dó', 48], ['Mi', 52], ['Sol', 55], ['Dó', 60], ['Mi', 64], ['Sol', 67], ['Dó', 72], ['Dó', 84]].forEach(([n, k]) => {
  const b = document.createElement('button');
  b.textContent = n;
  const liga = async (e) => { e.preventDefault(); if (!ctx) await ligarSom(); b.classList.add('on'); nota(true, k, 100); };
  const desliga = () => { if (b.classList.contains('on')) { b.classList.remove('on'); nota(false, k, 0); } };
  b.addEventListener('pointerdown', liga);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, desliga);
  $('notas').appendChild(b);
});

// ---------- 2. teclado ----------
let midi = null, saidaDaw = null, dawLigado = false, atrasos = [];
const ehDaw = (p) => /DAW|MIDI ?(IN|OUT)? ?2\b|port 2|\b2$/i.test(p.name || '');
async function ligarMidi() {
  $('visMidi').classList.remove('erro');
  if (!navigator.requestMIDIAccess) { luz('luzMidi', 'erro'); R.midi = 'navegador sem Web MIDI'; resultado(); return erro('visMidi', 'este navegador não lê teclado USB. Abra pelo Chrome.'); }
  try {
    try { midi = await navigator.requestMIDIAccess({ sysex: true }); R.sysex = 'sim'; }
    catch (e) { midi = await navigator.requestMIDIAccess(); R.sysex = 'nao (' + e.name + ')'; }
    midi.onstatechange = portas;
    portas();
  } catch (e) {
    luz('luzMidi', 'erro'); erro('visMidi', e); R.midi = 'ERRO ' + e; resultado();
    if (e && e.name === 'NotAllowedError') $('visMidi').textContent = 'O Chrome não deu permissão para ler o teclado.\nToque no cadeado ao lado do endereço, libere "Dispositivos MIDI" e tente de novo.';
  }
}
function portas() {
  const ent = [...midi.inputs.values()], sai = [...midi.outputs.values()];
  for (const p of ent) p.onmidimessage = (e) => chegou(p, e);
  saidaDaw = sai.find(ehDaw) || (sai.length > 1 ? sai[1] : null);
  $('btDaw').disabled = !saidaDaw;
  R.midi = 'entradas: ' + (ent.map((p) => p.name).join(' | ') || 'nenhuma') + ' / saidas: ' + (sai.map((p) => p.name).join(' | ') || 'nenhuma');
  if (!ent.length) { luz('luzMidi', ''); $('visMidi').textContent = 'Nenhum teclado encontrado.\nConfira o cabo e o adaptador e toque em "Procurar o teclado" de novo.'; }
  else { luz('luzMidi', 'ok'); $('visMidi').textContent = 'Entradas:\n' + ent.map((p) => '  ' + p.name).join('\n') + '\nSaídas:\n' + (sai.map((p) => '  ' + p.name).join('\n') || '  nenhuma'); }
  resultado();
}
function chegou(p, e) {
  const d = e.data, st = d[0] & 0xf0, ch = d[0] & 15;
  if (d[0] >= 0xf8) return;
  const at = performance.now() - e.timeStamp;
  if (at >= 0 && at < 500) { atrasos.push(at); if (atrasos.length > 200) atrasos.shift(); }
  const hex = [...d.slice(0, 8)].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  let oque = hex;
  if (st === 0x90 && d[2]) oque = `tecla ${d[1]} força ${d[2]}`;
  else if (st === 0x80 || st === 0x90) oque = `tecla ${d[1]} solta`;
  else if (st === 0xb0) oque = `controle ${d[1]} = ${d[2]}`;
  else if (st === 0xe0) oque = 'roda de pitch';
  $('visMsg').textContent = `${p.name}\ncanal ${ch + 1}: ${oque}   [${hex}]`;
  (R.vistos = R.vistos || {})[p.name + ' ' + (d[0] & 0xf0).toString(16) + '/' + (ch + 1)] = 1;
  if (ehDaw(p) && midi.inputs.size > 1) return;         // porta DAW: so mostra, nao toca
  if (st === 0x90) nota(d[2] > 0, d[1], d[2]);
  else if (st === 0x80) nota(false, d[1], 0);
  else if (st === 0xb0 && d[1] === 64) motor && motor.port.postMessage({ t: 'pedal', ch: 0, v: d[2] >= 64 });
  else if (st === 0xe0) motor && motor.port.postMessage({ t: 'bend', ch: 0, v: ((d[2] << 7 | d[1]) - 8192) / 8192 });
}
function modoDaw(liga) {
  if (!saidaDaw) return;
  try { saidaDaw.send([0x9f, 0x0c, liga ? 0x7f : 0]); dawLigado = liga; R.daw = 'enviado para ' + saidaDaw.name; } catch (e) { R.daw = 'ERRO ' + e; }
  $('btDaw').textContent = dawLigado ? 'Desligar modo DAW' : 'Ligar modo DAW';
  resultado();
}
$('btMidi').onclick = ligarMidi;
$('btDaw').onclick = () => modoDaw(!dawLigado);
addEventListener('pagehide', () => dawLigado && modoDaw(false));

// ---------- 3. arquivos SF2 ----------
async function pasta() { return navigator.storage && navigator.storage.getDirectory ? navigator.storage.getDirectory() : null; }
async function listar() {
  const ul = $('guardados'); ul.textContent = '';
  let dir; try { dir = await pasta(); } catch (e) { dir = null; }
  if (!dir) return;
  const nomes = [];
  for await (const [nome, h] of dir.entries()) if (h.kind === 'file') nomes.push(nome);
  nomes.sort();
  for (const nome of nomes) {
    const f = await (await dir.getFileHandle(nome)).getFile();
    const li = document.createElement('li');
    li.innerHTML = '<span></span><small></small><button>Carregar</button><button>Apagar</button>';
    li.children[0].textContent = nome; li.children[1].textContent = mb(f.size);
    li.children[2].onclick = () => carregar(f, nome);
    li.children[3].onclick = async () => { await dir.removeEntry(nome); listar(); };
    ul.appendChild(li);
  }
  if (navigator.storage.estimate) { const e = await navigator.storage.estimate(); R.espaco = `usado ${mb(e.usage || 0)} de ${mb(e.quota || 0)}`; }
  resultado();
}
async function guardar(file) {
  const dir = await pasta();
  if (!dir) return false;
  if (navigator.storage.persist) R.persistente = (await navigator.storage.persist()) ? 'sim' : 'nao';
  const w = await (await dir.getFileHandle(file.name, { create: true })).createWritable();
  await w.write(file); await w.close();
  return true;
}
async function carregar(file, nome) {
  const vis = $('visSf'); vis.classList.remove('erro');
  try {
    if (!ctx) await ligarSom();
    vis.textContent = 'Lendo ' + nome + ' ...';
    const t0 = performance.now();
    const sf = await abrirSf2(file);
    const buf = await sf.lerAmostras();
    const id = proxBanco++;
    if (bancoAtual) motor.port.postMessage({ t: 'tirar', id: bancoAtual });
    motor.port.postMessage({ t: 'banco', id, buf }, [buf]);
    bancoAtual = id; sfAtual = sf;
    const ms = Math.round(performance.now() - t0);
    const sel = $('timbres'); sel.textContent = '';
    sf.timbres.forEach((t, i) => { const o = document.createElement('option'); o.value = i; o.textContent = (t.banco === 128 ? 'Bateria: ' : '') + t.nome; sel.appendChild(o); });
    sel.hidden = sf.timbres.length < 2;
    escolher(0);
    vis.textContent = `${nome}\n${mb(file.size)}, ${sf.timbres.length} timbre(s), carregado em ${(ms / 1000).toFixed(1)} s\nToque no teclado ou nos quadros do passo 1.`;
    (R.sf2 = R.sf2 || []).push(`${nome}: ${mb(file.size)}, ${sf.timbres.length} timbres, ${ms} ms`);
    luz('luzSf', 'ok');
  } catch (e) { luz('luzSf', 'erro'); erro('visSf', e); (R.sf2 = R.sf2 || []).push(nome + ': ERRO ' + (e.message || e)); }
  resultado();
}
function escolher(i) { motor.port.postMessage({ t: 'timbre', ch: 0, id: bancoAtual, regs: sfAtual.regioes(sfAtual.timbres[i]) }); }
$('timbres').onchange = (e) => escolher(+e.target.value);
$('arq').onchange = async (e) => {
  const arquivos = [...e.target.files]; e.target.value = '';
  for (const f of arquivos) {
    let salvo = false;
    try { $('visSf').textContent = 'Guardando ' + f.name + ' no app ...'; salvo = await guardar(f); } catch (err) { R.guardar = 'ERRO ' + err; }
    await carregar(f, f.name);
    if (!salvo) $('visSf').textContent += '\nAviso: não consegui guardar o arquivo no app; ele vale só até fechar.';
  }
  listar();
};

// ---------- 4. instalar ----------
let convite = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); convite = e; $('btInstalar').hidden = false; });
$('btInstalar').onclick = async () => { if (convite) { convite.prompt(); convite = null; $('btInstalar').hidden = true; } };
const instalado = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
$('visApp').textContent = instalado ? 'Aberto como app instalado.' : 'Aberto pelo navegador (ainda não instalado).';
R.instalado = instalado ? 'sim' : 'nao';
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(() => { R.offline = 'ok'; resultado(); }, (e) => { R.offline = 'ERRO ' + e; resultado(); });

// ---------- 5. resultado ----------
function resultado() {
  const med = atrasos.length ? (atrasos.reduce((a, b) => a + b, 0) / atrasos.length).toFixed(1) + ' ms (max ' + Math.max(...atrasos).toFixed(1) + ')' : '-';
  $('resultado').textContent = [
    'Synth Tablet ' + VERSAO,
    'Navegador: ' + navigator.userAgent,
    'Memoria informada: ' + (navigator.deviceMemory || '?') + ' GB, nucleos: ' + (navigator.hardwareConcurrency || '?'),
    'Tela: ' + screen.width + 'x' + screen.height + ' @' + devicePixelRatio,
    'Som: ' + (R.som || 'nao ligado'),
    'Teclado: ' + (R.midi || 'nao procurado'),
    'SysEx: ' + (R.sysex || '-') + ' | Modo DAW: ' + (R.daw || 'nao testado'),
    'Mensagens vistas: ' + (R.vistos ? Object.keys(R.vistos).join(', ') : 'nenhuma'),
    'Atraso do teclado ate o app: ' + med,
    'SF2: ' + (R.sf2 ? R.sf2.join(' ; ') : 'nenhum'),
    'Espaco: ' + (R.espaco || '-') + ' | permanente: ' + (R.persistente || '-') + (R.guardar ? ' | guardar: ' + R.guardar : ''),
    'Maximo de vozes: ' + (R.vozes || 0),
    'Instalado: ' + R.instalado + ' | sem internet: ' + (R.offline || '-'),
  ].join('\n');
}
$('btCopiar').onclick = async () => {
  resultado();
  const t = $('resultado').textContent;
  try { await navigator.clipboard.writeText(t); $('btCopiar').textContent = 'Copiado'; }
  catch (e) { const r = document.createRange(); r.selectNodeContents($('resultado')); getSelection().removeAllRanges(); getSelection().addRange(r); $('btCopiar').textContent = 'Selecionado: copie'; }
  setTimeout(() => { $('btCopiar').textContent = 'Copiar resultado'; }, 2500);
};
setInterval(resultado, 3000);
listar(); resultado();
