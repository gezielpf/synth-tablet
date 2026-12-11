// Novation Launchkey MK4 no modo DAW, pelo Web MIDI do Chrome.
// O teclado tem duas portas: a das teclas (notas, rodas, pedal) e a "DAW" (faders, knobs, pads, botoes).
// No Android as duas aparecem com o MESMO nome; entao a ordem decide, e o tipo de mensagem confirma.
export const COR = { OFF: 0, BRANCO: 3, VERMELHO: 5, LARANJA: 9, AMARELO: 13, VERDE: 21, CIANO: 37, AZUL: 45, ROXO: 49, ROSA: 57 };
const SYSEX = [0xF0, 0x00, 0x20, 0x29, 0x02, 0x14];

export class Launchkey {
  constructor({ tecla, daw, mudou }) {
    this.aoTecla = tecla; this.aoDaw = daw; this.aoMudar = mudou;
    this.midi = null; this.entTeclas = null; this.entDaw = null; this.saiDaw = null;
    this.sysex = false; this.lcdFila = new Map(); this.lcdTimer = 0;
    this.ultimoSetup = 0;
  }

  get conectado() { return !!(this.entTeclas || this.entDaw); }

  descricao() {
    if (!this.midi) return 'Teclado ainda não procurado';
    if (!this.conectado) return 'Nenhum teclado encontrado';
    return (this.entTeclas ? this.entTeclas.name : '?') + (this.saiDaw ? ' (modo DAW)' : '');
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
    const ent = [...this.midi.inputs.values()].filter((p) => p.state !== 'disconnected');
    const sai = [...this.midi.outputs.values()].filter((p) => p.state !== 'disconnected');
    const entLk = ent.filter(ehLk), saiLk = sai.filter(ehLk);
    const usar = entLk.length ? entLk : ent;
    let teclas = usar.find((p) => !ehDaw(p)) || usar[0] || null;
    let daw = usar.find((p) => ehDaw(p) && p !== teclas) || usar.find((p) => p !== teclas) || null;
    if (this.troca && teclas && daw) [teclas, daw] = [daw, teclas];
    const usarS = saiLk.length ? saiLk : sai;
    let saiDaw = usarS.find(ehDaw) || (usarS.length > 1 ? usarS[1] : null);
    if (this.troca && usarS.length > 1) saiDaw = usarS.find((p) => p !== saiDaw) || saiDaw;
    for (const p of ent) p.onmidimessage = null;
    this.entTeclas = teclas; this.entDaw = daw; const antes = this.saiDaw; this.saiDaw = saiDaw;
    if (teclas) teclas.onmidimessage = (e) => this.chegou(e, false);
    if (daw) daw.onmidimessage = (e) => this.chegou(e, true);
    if (this.saiDaw && (this.saiDaw !== antes || performance.now() - this.ultimoSetup > 5000)) this.setup();
    if (this.aoMudar) this.aoMudar();
  }

  chegou(e, daDaw) {
    const d = e.data, st = d[0];
    if (st >= 0xF0) return;
    // faders e knobs do modo DAW so saem pela porta DAW: se vierem pela outra, as portas estao trocadas
    if (!daDaw && st === 0xBF && ((d[1] >= 0x05 && d[1] <= 0x0D) || (d[1] >= 0x15 && d[1] <= 0x1C)) && this.entDaw) {
      this.troca = !this.troca; this.portas();
      daDaw = true;
    }
    if (daDaw) this.aoDaw(st, d[1] | 0, d[2] | 0);
    else this.aoTecla(st, d[1] | 0, d[2] | 0);
  }

  enviar(msg) { try { if (this.saiDaw) this.saiDaw.send(msg); } catch (e) {} }

  setup() {
    if (!this.saiDaw) return;
    this.ultimoSetup = performance.now();
    this.enviar([0x9F, 0x0C, 0x7F]);                 // liga o modo DAW
    setTimeout(() => {
      this.enviar([0xB6, 0x1D, 0x02]);               // pads no layout DAW
      this.enviar([0xB6, 0x1E, 0x02]);               // knobs absolutos
      this.enviar([0xB6, 0x1F, 0x01]);               // faders no modo volume
      if (this.aoMudar) this.aoMudar(true);
    }, 120);
    // ligado junto com o tablet, o teclado as vezes ainda nao estava pronto: repete
    clearTimeout(this.tRep);
    this.tRep = setTimeout(() => { if (this.saiDaw) { this.enviar([0x9F, 0x0C, 0x7F]); setTimeout(() => { this.enviar([0xB6, 0x1D, 0x02]); this.enviar([0xB6, 0x1E, 0x02]); this.enviar([0xB6, 0x1F, 0x01]); if (this.aoMudar) this.aoMudar(true); }, 120); } }, 3000);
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
