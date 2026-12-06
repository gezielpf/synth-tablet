// Motor de som: roda na linha de audio do navegador (AudioWorklet).
const POLI = 64, CANAIS = 16;
class Motor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bancos = new Map();            // id -> Int16Array com as amostras
    this.canais = [];
    for (let i = 0; i < CANAIS; i++) this.canais.push({ banco: null, regs: null, vol: 1, pedal: false, bend: 1 });
    this.vozes = [];
    this.geral = 0.5; this.limite = 1; this.pico = 0; this.blocos = 0; this.ordem = 0; this.toque = 0;
    this.port.onmessage = (e) => this.msg(e.data);
  }
  msg(m) {
    const c = this.canais[m.ch | 0];
    switch (m.t) {
      case 'banco': this.bancos.set(m.id, new Int16Array(m.buf)); break;
      case 'tirar': this.bancos.delete(m.id); for (const x of this.canais) if (x.banco === m.id) { x.banco = null; x.regs = null; } this.vozes = this.vozes.filter(v => v.banco !== m.id); break;
      case 'timbre': c.banco = m.id; c.regs = m.regs; break;
      case 'on': this.on(m.ch | 0, m.k, m.v); break;
      case 'off': this.off(m.ch | 0, m.k); break;
      case 'pedal': c.pedal = !!m.v; if (!c.pedal) for (const v of this.vozes) if (v.ch === (m.ch | 0) && v.preso) { v.preso = false; v.fase = 5; } break;
      case 'bend': c.bend = Math.pow(2, (m.v * 2) / 12); break;
      case 'vol': c.vol = m.v * m.v; break;
      case 'geral': this.geral = m.v; break;
      case 'panico': this.vozes.length = 0; break;
    }
  }
  nova(v) {
    if (this.vozes.length >= POLI) {
      let j = 0;
      for (let i = 1; i < this.vozes.length; i++) if (this.vozes[i].ordem < this.vozes[j].ordem) j = i;
      this.vozes.splice(j, 1);
    }
    v.ordem = this.ordem++;
    this.vozes.push(v);
  }
  on(ch, k, vel) {
    if (vel <= 0) return this.off(ch, k);
    const c = this.canais[ch];
    for (const v of this.vozes) if (v.ch === ch && v.k === k && v.fase < 5) { v.fase = 5; v.preso = false; }
    if (!c.regs) {     // sem timbre carregado: som de teste simples
      this.nova({ ch, k, osc: true, f: 440 * Math.pow(2, (k - 69) / 12) / sampleRate, ph: 0, lp: 0, g: Math.pow(vel / 127, 2) * 0.35, fase: 1, amp: 0, db: 0, t: 0,
        espera: 0, ataque: 0.004, segura: 0, queda: 0.8, sustDb: 9, solta: 0.25, pl: 0.7, pr: 0.7, preso: false });
      return;
    }
    const dados = this.bancos.get(c.banco);
    if (!dados) return;
    const toque = ++this.toque;
    for (const r of c.regs) {
      if (k < r.k0 || k > r.k1 || vel < r.v0 || vel > r.v1) continue;
      if (r.fim > dados.length) continue;
      if (r.excl) for (const v of this.vozes) if (v.ch === ch && v.excl === r.excl && v.toque !== toque) { v.fase = 5; v.solta = 0.02; v.preso = false; }
      const kk = r.nota >= 0 ? r.nota : k, vv = r.forca > 0 ? r.forca : vel;
      const semis = (kk - r.raiz) * r.escala / 100 + r.afin / 100;
      const a = (r.pan + 1) * Math.PI / 4;
      this.nova({ ch, k, osc: false, banco: c.banco, d: dados, r, pos: r.ini, passo: Math.pow(2, semis / 12) * r.taxa / sampleRate,
        g: Math.pow(vv / 127, 2) * Math.pow(10, -r.aten / 20), pl: Math.cos(a), pr: Math.sin(a),
        fase: r.espera > 0 ? 0 : 1, amp: 0, db: 0, t: 0, excl: r.excl, toque,
        espera: r.espera, ataque: r.ataque, segura: r.segura, queda: r.queda, sustDb: r.sustDb, solta: r.solta, preso: false });
    }
  }
  off(ch, k) {
    const c = this.canais[ch];
    for (const v of this.vozes) {
      if (v.ch !== ch || v.k !== k || v.fase >= 5) continue;
      if (c.pedal) v.preso = true; else v.fase = 5;
    }
  }
  // envelope: devolve o ganho no fim do bloco de n amostras (0 = voz terminou)
  env(v, n) {
    const dt = n / sampleRate;
    v.t += dt;
    switch (v.fase) {
      case 0: if (v.t >= v.espera) { v.fase = 1; v.t = 0; } return 0.0000001;
      case 1:
        v.amp = v.ataque > 0 ? Math.min(1, v.amp + dt / v.ataque) : 1;
        if (v.amp >= 1) { v.fase = 2; v.t = 0; }
        return Math.max(v.amp, 0.0000001);
      case 2: if (v.t >= v.segura) v.fase = 3; return 1;
      case 3:
        v.db += v.queda > 0 ? 100 * dt / v.queda : 100;
        if (v.db >= v.sustDb) { v.db = v.sustDb; v.fase = 4; }
        break;
      case 4: break;
      default:
        if (v.amp < 1 && v.db === 0) { v.db = -20 * Math.log10(Math.max(v.amp, 0.00001)); v.amp = 1; }
        v.db += 100 * dt / Math.max(v.solta, 0.005);
    }
    if (v.db >= 96) return 0;
    return Math.pow(10, -v.db / 20);
  }
  process(_, saidas) {
    const L = saidas[0][0], R = saidas[0][1] || saidas[0][0], n = L.length;
    for (let i = this.vozes.length - 1; i >= 0; i--) {
      const v = this.vozes[i], c = this.canais[v.ch];
      const g0 = v.gAnt === undefined ? (v.fase === 1 && v.ataque > 0 ? 0 : 1) : v.gAnt;
      const g1 = this.env(v, n);
      let vivo = g1 > 0;
      const base = v.g * c.vol, dg = (g1 - g0) / n;
      let g = g0;
      if (v.osc) {
        const f = v.f * c.bend, corte = Math.min(0.5, v.f * 9);
        for (let j = 0; j < n; j++) {
          v.ph += f; if (v.ph >= 1) v.ph -= 1;
          v.lp += corte * ((2 * v.ph - 1) - v.lp);
          const s = v.lp * base * g; g += dg;
          L[j] += s * v.pl; R[j] += s * v.pr;
        }
      } else {
        const d = v.d, r = v.r, passo = v.passo * c.bend;
        const laco = r.laco === 1 || (r.laco === 3 && v.fase < 5);
        const tam = r.lf - r.li, ult = r.fim - 1;
        let pos = v.pos;
        for (let j = 0; j < n; j++) {
          if (laco) { if (pos >= r.lf) pos -= tam * Math.floor((pos - r.li) / tam); }
          else if (pos >= ult) { vivo = false; break; }
          const p0 = pos | 0, fr = pos - p0;
          let p1 = p0 + 1;
          if (laco && p1 >= r.lf) p1 = r.li;
          const s = (d[p0] + (d[p1] - d[p0]) * fr) * 0.000030517578125 * base * g;
          g += dg;
          L[j] += s * v.pl; R[j] += s * v.pr;
          pos += passo;
        }
        v.pos = pos;
      }
      v.gAnt = g1;
      if (!vivo) this.vozes.splice(i, 1);
    }
    // volume geral + limitador suave (abaixa o ganho em vez de cortar o som)
    let pico = 0;
    for (let j = 0; j < n; j++) {
      L[j] *= this.geral; if (R !== L) R[j] *= this.geral;
      const a = Math.max(Math.abs(L[j]), Math.abs(R[j])); if (a > pico) pico = a;
    }
    const alvo = pico > 0.95 ? 0.95 / pico : 1;
    const novo = alvo < this.limite ? alvo : this.limite + (alvo - this.limite) * 0.02;
    const dl = (novo - this.limite) / n; let lim = this.limite;
    for (let j = 0; j < n; j++) { lim += dl; L[j] *= lim; if (R !== L) R[j] *= lim; }
    this.limite = novo;
    if (pico > this.pico) this.pico = pico;
    if (++this.blocos >= 30) { this.port.postMessage({ vozes: this.vozes.length, pico: this.pico }); this.blocos = 0; this.pico = 0; }
    return true;
  }
}
registerProcessor('motor', Motor);
