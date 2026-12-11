// Novation Launchkey MK4 no modo DAW, pelo Web MIDI do Chrome.
// O teclado tem duas portas: a das teclas (notas, rodas, pedal) e a "DAW" (faders, knobs, pads, botoes).
// No Android as duas aparecem com o MESMO nome; entao a ordem decide, e o tipo de mensagem confirma.
export const COR = { OFF: 0, BRANCO: 3, VERMELHO: 5, LARANJA: 9, AMARELO: 13, VERDE: 21, CIANO: 37, AZUL: 45, ROXO: 49, ROSA: 57 };
const SYSEX = [0xF0, 0x00, 0x20, 0x29, 0x02, 0x14];

// Os pads no layout DAW mandam estas notas no canal 1 da porta DAW
const PADS = new Set([0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77]);
const BOTOES = new Set([0x25, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, 0x66, 0x67, 0x68, 0x69, 0x73, 0x74, 0x75, 0x76,
  0x4A, 0x4B, 0x4C, 0x4D, 0x33, 0x34, 0x6A, 0x6B]);

export class Launchkey {
  constructor({ tecla, daw, mudou }) {
    this.aoTecla = tecla; this.aoDaw = daw; this.aoMudar = mudou;
    this.midi = null; this.entradas = []; this.saidas = []; this.saiDaw = null;
    this.papel = new Map();           // id da porta de entrada -> 'daw' | 'teclas' (aprendido pelas mensagens)
    this.contagem = new Map();        // id -> mensagens recebidas
    this.respostaDaw = false;         // o teclado respondeu ao modo DAW?
    this.sysex = false; this.lcdFila = new Map(); this.lcdTimer = 0;
  }

  get conectado() { return this.entradas.length > 0; }

  descricao() {
    if (!this.midi) return 'Teclado ainda não procurado';
    if (!this.conectado) return 'Nenhum teclado encontrado';
    const ent = this.entradas.map((p, k) => `entrada ${k + 1}: ${this.papel.get(p.id) || '?'} (${this.contagem.get(p.id) || 0} mensagens)`).join(' · ');
    const sai = this.saiDaw ? `saída DAW: ${this.saidas.indexOf(this.saiDaw) + 1} de ${this.saidas.length}` : 'sem saída DAW';
    return `${this.entradas[0].name} · ${ent} · ${sai}${this.respostaDaw ? ' · modo DAW ativo' : ''}`;
  }

  async conectar() {
    if (!navigator.requestMIDIAccess) throw new Error('Este navegador não lê teclado USB. Use o Chrome.');
    try { this.midi = await navigator.requestMIDIAccess({ sysex: true }); this.sysex = true; }
    catch (e) { this.midi = await navigator.requestMIDIAccess(); this.sysex = false; }
    this.midi.onstatechange = () => { clearTimeout(this.tPortas); this.tPortas = setTimeout(() => this.portas(), 300); };
    this.portas();
  }

  portas() {
    const ehLk = (p) => /launchkey/i.test(p.name || '') || /novation/i.test(p.manufacturer || '');
    const ehDaw = (p) => /daw|midiin2|midiout2|\(2\)|\b2$/i.test(p.name || '');
    let ent = [...this.midi.inputs.values()].filter((p) => p.state !== 'disconnected');
    let sai = [...this.midi.outputs.values()].filter((p) => p.state !== 'disconnected');
    if (ent.some(ehLk)) ent = ent.filter(ehLk);
    if (sai.some(ehLk)) sai = sai.filter(ehLk);
    for (const p of this.entradas) p.onmidimessage = null;
    this.entradas = ent; this.saidas = sai;
    // palpite inicial pelo nome ou pela ordem; as mensagens corrigem depois
    ent.forEach((p, k) => { if (!this.papel.has(p.id)) this.papel.set(p.id, ehDaw(p) ? 'daw' : (ent.length > 1 && k === 1 && !ent.some(ehDaw) ? 'daw' : 'teclas')); });
    for (const p of ent) p.onmidimessage = (e) => this.chegou(e, p);
    const antes = this.saiDaw;
    if (!this.saiDaw || !sai.includes(this.saiDaw)) this.saiDaw = sai.find(ehDaw) || (sai.length > 1 ? sai[1] : sai[0] || null);
    if (this.saiDaw && this.saiDaw !== antes) this.setup();
    if (this.aoMudar) this.aoMudar();
  }

  chegou(e, porta) {
    const d = e.data, st = d[0], tipo = st & 0xF0, ch = st & 0x0F;
    if (st >= 0xF0) return;
    this.contagem.set(porta.id, (this.contagem.get(porta.id) || 0) + 1);
    // o que so a porta DAW manda
    const soDaw = st === 0xBF || st === 0xB6 || st === 0x9F || (st === 0xB0 && BOTOES.has(d[1]));
    if (soDaw) {
      if (this.papel.get(porta.id) !== 'daw') {
        this.papel.set(porta.id, 'daw');
        for (const p of this.entradas) if (p !== porta && this.papel.get(p.id) === 'daw') this.papel.set(p.id, 'teclas');
        if (this.aoMudar) this.aoMudar();
      }
      if (!this.respostaDaw) { this.respostaDaw = true; if (this.aoMudar) this.aoMudar(true); }
    }
    // o que so a porta das teclas manda: roda de pitch, pressao de canal e notas fora da area dos pads
    const soTeclas = tipo === 0xE0 || tipo === 0xD0 || (st === 0xB0 && (d[1] === 1 || d[1] === 64)) ||
      ((tipo === 0x90 || tipo === 0x80) && ch === 0 && !PADS.has(d[1]));
    if (soTeclas && this.papel.get(porta.id) !== 'teclas' && this.entradas.length > 1) {
      this.papel.set(porta.id, 'teclas');
      for (const p of this.entradas) if (p !== porta) this.papel.set(p.id, 'daw');
      if (this.aoMudar) this.aoMudar();
    }
    // destino de cada mensagem: pelo conteudo, e pela porta so quando o conteudo nao decide
    let paraDaw;
    if (soDaw || (ch === 9 && (tipo === 0x90 || tipo === 0x80))) paraDaw = true;
    else if (soTeclas) paraDaw = false;
    else if ((tipo === 0x90 || tipo === 0x80) && PADS.has(d[1])) paraDaw = this.papel.get(porta.id) === 'daw';
    else paraDaw = this.papel.get(porta.id) === 'daw';
    if (paraDaw) this.aoDaw(st, d[1] | 0, d[2] | 0);
    else this.aoTecla(st, d[1] | 0, d[2] | 0);
  }

  enviar(msg) { try { if (this.saiDaw) this.saiDaw.send(msg); } catch (e) {} }

  ligarDaw(porta) {
    try {
      porta.send([0x9F, 0x0C, 0x7F]);                // liga o modo DAW
      setTimeout(() => {
        try {
          porta.send([0xB6, 0x1D, 0x02]);            // pads no layout DAW
          porta.send([0xB6, 0x1E, 0x02]);            // knobs absolutos
          porta.send([0xB6, 0x1F, 0x01]);            // faders no modo volume
        } catch (e) {}
        if (this.aoMudar) this.aoMudar(true);
      }, 120);
    } catch (e) {}
  }

  setup() {
    if (!this.saiDaw) return;
    this.ligarDaw(this.saiDaw);
    // se o teclado nao responder pela porta escolhida, tenta a outra saida
    clearTimeout(this.tRep);
    this.tRep = setTimeout(() => {
      if (this.respostaDaw || this.saidas.length < 2) { if (this.saiDaw) this.ligarDaw(this.saiDaw); return; }
      const outra = this.saidas.find((p) => p !== this.saiDaw);
      if (outra) { this.saiDaw = outra; this.ligarDaw(outra); if (this.aoMudar) this.aoMudar(); }
    }, 1500);
  }

  desligarDaw() { this.enviar([0x9F, 0x0C, 0x00]); }

  // visor do teclado: alvo 0x20 = som atual, 0x21 = aviso rapido
  lcd(alvo, l1, l2) {
    if (!this.sysex || !this.saiDaw) return;
    this.lcdFila.set(alvo, [l1, l2]);
    if (this.lcdTimer) return;
    this.lcdTimer = setTimeout(() => {
      this.lcdTimer = 0;
      const txt = (s) => [...String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')].slice(0, 16).map((c) => { const k = c.charCodeAt(0); return k >= 0x20 && k <= 0x7E ? k : 0x3F; });
      for (const [a, [x, y]] of this.lcdFila) {
        this.enviar([...SYSEX, 0x04, a, 0x01, 0xF7]);
        this.enviar([...SYSEX, 0x06, a, 0x00, ...txt(x), 0xF7]);
        this.enviar([...SYSEX, 0x06, a, 0x01, ...txt(y), 0xF7]);
        this.enviar([...SYSEX, 0x04, a, 0x7F, 0xF7]);
      }
      this.lcdFila.clear();
    }, 25);
  }
}
