// Motor de som do Synth Tablet. Roda na linha de audio do navegador (AudioWorklet).
// Recebe mensagens do app (notas, volumes, sons) e gera o som de todas as familias.
//
// Cuidados contra estalo:
//  - voz que chega ao fim da gravacao some em rampa curta, nunca de um corte seco;
//  - quando falta voz, a voz sacrificada tambem some em rampa (3 ms);
//  - volume e filtro de cada familia andam em rampa;
//  - NADA de criar objetos enquanto toca: as vozes vem de um estoque fixo, criado uma vez.
//    Objeto novo vira lixo, e a limpeza do lixo para a linha de audio por alguns
//    milissegundos: e isso que o diagnostico do tablet mostrou (blocos de ate 14 ms).
const CANAIS = 24;
const FADE_FIM = 256;          // amostras da gravacao usadas para sumir no fim
const KILL_S = 0.003;          // rampa da voz sacrificada
const DIAG_S = 30;             // segundos de som guardados para o diagnostico
const ESTOQUE = 1100;          // vozes prontas (o maximo escolhido e 512; sobra para as que estao sumindo)
const NOTAS_LOG = 4096;
const MOTIVOS = ['', 'canal sem som', 'arquivo nao esta na memoria', 'amostra fora do arquivo', 'nenhuma regiao para esta tecla/forca'];

function vozVazia() {
  return { ch: 0, k: 0, osc: false, f: 0, ph: 0, lp: 0, banco: 0, d: null, r: null, pos: 0, passo: 0, g: 0, pl: 0, pr: 0,
    fase: 0, amp: 0, db: 0, t: 0, gAnt: 0, kill: 1, gk: 0, toque: 0, excl: 0, espera: 0, ataque: 0, segura: 0, queda: 0,
    sustDb: 0, solta: 0, fc: 20000, fq: 0.707, s1: 0, s2: 0, acabou: false, ordem: 0 };
}

class Motor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bancos = new Map();
    this.canais = [];
    for (let i = 0; i < CANAIS; i++) {
      // vol/filtro = alvo; volA/filtroA = valor em uso, que anda em rampa ate o alvo
      this.canais.push({ banco: 0, regs: null, vol: 1, volA: 1, v0: 1, v1: 1, bend: 1, filtro: 1, filtroA: 1, q: 0, atk: 1, rel: 1, teste: false });
    }
    this.livres = [];
    for (let i = 0; i < ESTOQUE; i++) this.livres.push(vozVazia());
    this.vozes = [];
    this.maxVozes = 256;
    this.ordem = 0;
    this.blocos = 0; this.pico = 0; this.picoVozes = 0; this.roubos = 0; this.ms = 0; this.msMax = 0;
    this.relogio = (globalThis.performance && performance.now) ? () => performance.now() : () => Date.now();
    this.medida = { vozes: 0, picoVozes: 0, pico: 0, roubos: 0, carga: 0, blocoMax: 0, mudas: 0, ultimaMuda: null };
    // diagnostico: os ultimos 30 s do som que saiu, o tempo de cada bloco e cada nota recebida
    this.diagN = Math.floor(sampleRate * DIAG_S / 128) * 128;
    this.diagL = new Float32Array(this.diagN); this.diagR = new Float32Array(this.diagN); this.diagPos = 0;
    this.blocoMs = new Float32Array(this.diagN / 128); this.blocoVozes = new Uint16Array(this.diagN / 128);
    this.notaF = new Float64Array(NOTAS_LOG); this.notaI = new Int16Array(NOTAS_LOG * 5); this.notaPos = 0; this.notaTotal = 0;
    this.mudas = 0; this.ultimaMuda = null;
    this.port.onmessage = (e) => this.msg(e.data);
  }

  msg(m) {
    const c = this.canais[m.ch | 0];
    switch (m.t) {
      case 'banco': this.bancos.set(m.id, new Int16Array(m.buf)); break;
      case 'tirar':
        this.bancos.delete(m.id);
        for (let i = this.vozes.length - 1; i >= 0; i--) if (this.vozes[i].banco === m.id) this.soltar(i);
        for (let i = 0; i < CANAIS; i++) if (this.canais[i].banco === m.id) { this.canais[i].banco = 0; this.canais[i].regs = null; }
        break;
      case 'timbre': c.banco = m.id; c.regs = m.regs; c.teste = !m.regs; break;
      case 'on': this.on(m.ch | 0, m.k, m.v); break;
      case 'off': this.off(m.ch | 0, m.k); break;
      case 'tudo-off': for (let i = 0; i < this.vozes.length; i++) { const v = this.vozes[i]; if (v.ch === (m.ch | 0) && v.fase < 5) v.fase = 5; } break;
      case 'bend': c.bend = Math.pow(2, (m.v * 2) / 12); break;
      case 'vol': c.vol = m.v; break;
      case 'filtro': c.filtro = m.v; c.q = m.q || 0; break;
      case 'env': c.atk = m.atk; c.rel = m.rel; break;
      case 'max': this.maxVozes = m.v; break;
      // as mesmas mudancas para as 16 familias numa mensagem so (menos lixo do que 16 mensagens)
      case 'bend16': { const b = Math.pow(2, (m.v * 2) / 12); for (let i = 0; i < 16; i++) this.canais[i].bend = b; break; }
      case 'filtro16': for (let i = 0; i < 16; i++) { this.canais[i].filtro = m.v; this.canais[i].q = m.q || 0; } break;
      case 'env16': for (let i = 0; i < 16; i++) { this.canais[i].atk = m.atk; this.canais[i].rel = m.rel; } break;
      case 'panico': while (this.vozes.length) this.soltar(this.vozes.length - 1); break;
      case 'diag': this.despejar(); break;
    }
  }

  // tira a voz i da lista de ativas e devolve ao estoque (troca com a ultima: nao desloca a lista)
  soltar(i) {
    const v = this.vozes[i], ult = this.vozes.length - 1;
    if (i !== ult) this.vozes[i] = this.vozes[ult];
    this.vozes.length = ult;
    v.d = null; v.r = null;
    this.livres.push(v);
  }

  roubar() {
    // primeiro as vozes ja soltas, das mais antigas; senao a mais antiga de todas
    let j = -1, jSolta = -1;
    for (let i = 0; i < this.vozes.length; i++) {
      const v = this.vozes[i];
      if (v.fase === 6) continue;
      if (j < 0 || v.ordem < this.vozes[j].ordem) j = i;
      if (v.fase === 5 && (jSolta < 0 || v.ordem < this.vozes[jSolta].ordem)) jSolta = i;
    }
    const k = jSolta >= 0 ? jSolta : j;
    if (k >= 0) { const v = this.vozes[k]; v.gk = v.gAnt; v.fase = 6; v.kill = 1; this.roubos++; }
  }

  // pega uma voz do estoque, ja zerada (ou null se acabou o estoque)
  pegar(ch, k) {
    let ativas = 0;
    for (let i = 0; i < this.vozes.length; i++) if (this.vozes[i].fase !== 6) ativas++;
    if (ativas >= this.maxVozes) this.roubar();
    const v = this.livres.pop();
    if (!v) return null;
    v.ch = ch; v.k = k; v.osc = false; v.ph = 0; v.lp = 0; v.pos = 0; v.amp = 0; v.db = 0; v.t = 0; v.gAnt = 0;
    v.kill = 1; v.gk = 0; v.excl = 0; v.s1 = 0; v.s2 = 0; v.acabou = false; v.ordem = this.ordem++;
    this.vozes.push(v);
    return v;
  }

  on(ch, k, vel) {
    if (vel <= 0) { this.off(ch, k); return; }
    const antes = this.vozes.length;
    const motivo = this.on2(ch, k, vel);
    const nasceram = this.vozes.length - antes;
    const p = this.notaPos;
    this.notaF[p] = currentFrame;
    this.notaI[p * 5] = ch; this.notaI[p * 5 + 1] = k; this.notaI[p * 5 + 2] = vel; this.notaI[p * 5 + 3] = nasceram;
    this.notaI[p * 5 + 4] = nasceram ? 0 : (motivo || 4);
    this.notaPos = (p + 1) % NOTAS_LOG; this.notaTotal++;
    if (!nasceram && ch < 16) { this.mudas++; this.ultimaMuda = [ch, k, vel, MOTIVOS[motivo || 4]]; }
  }

  // devolve 0 ou o numero do motivo de nao ter tocado
  on2(ch, k, vel) {
    const c = this.canais[ch];
    if (!c.regs) {
      if (!c.teste) return 1;
      const v = this.pegar(ch, k);           // som de teste (familia sem som escolhido)
      if (!v) return 0;
      v.osc = true; v.f = 440 * Math.pow(2, (k - 69) / 12) / sampleRate; v.g = Math.pow(vel / 127, 2) * 0.3;
      v.pl = 0.7; v.pr = 0.7; v.fase = 1; v.espera = 0; v.ataque = 0.004; v.segura = 0; v.queda = 0.8; v.sustDb = 9; v.solta = 0.25;
      v.banco = 0; v.toque = 0; v.fc = 20000;
      return 0;
    }
    const dados = this.bancos.get(c.banco);
    if (!dados) return 2;
    const toque = ++this.ordem;
    let fora = false;
    const regs = c.regs;
    for (let i = 0; i < regs.length; i++) {
      const r = regs[i];
      if (k < r.k0 || k > r.k1 || vel < r.v0 || vel > r.v1) continue;
      if (r.fim > dados.length) { fora = true; continue; }
      if (r.excl) {
        for (let j = 0; j < this.vozes.length; j++) {
          const x = this.vozes[j];
          if (x.ch === ch && x.excl === r.excl && x.toque !== toque && x.fase < 6) { x.gk = x.gAnt; x.fase = 6; x.kill = 1; }
        }
      }
      const v = this.pegar(ch, k);
      if (!v) break;
      const kk = r.nota >= 0 ? r.nota : k, vv = r.forca > 0 ? r.forca : vel;
      const semis = (kk - r.raiz) * r.escala / 100 + r.afin / 100;
      const a = (r.pan + 1) * Math.PI / 4;
      v.banco = c.banco; v.d = dados; v.r = r; v.pos = r.ini;
      v.passo = Math.pow(2, semis / 12) * r.taxa / sampleRate;
      v.g = Math.pow(vv / 127, 2) * Math.pow(10, -r.aten / 20); v.pl = Math.cos(a); v.pr = Math.sin(a);
      v.fase = r.espera > 0 ? 0 : 1; v.toque = toque; v.excl = r.excl;
      v.espera = r.espera; v.ataque = Math.max(0.0008, r.ataque) * c.atk; v.segura = r.segura; v.queda = r.queda;
      v.sustDb = r.sustDb; v.solta = Math.max(0.006, r.solta) * c.rel; v.fc = r.fc; v.fq = r.fq;
    }
    return fora ? 3 : 0;
  }

  off(ch, k) {
    for (let i = 0; i < this.vozes.length; i++) { const v = this.vozes[i]; if (v.ch === ch && v.k === k && v.fase < 5) v.fase = 5; }
  }

  // envelope de volume: devolve o ganho no fim do bloco; v.acabou = true quando a voz terminou
  env(v, n) {
    const dt = n / sampleRate;
    v.t += dt;
    switch (v.fase) {
      case 0: if (v.t >= v.espera) { v.fase = 1; v.t = 0; } return 0;
      case 1:
        v.amp = Math.min(1, v.amp + dt / v.ataque);
        if (v.amp >= 1) { v.fase = 2; v.t = 0; }
        return v.amp;
      case 2: if (v.t >= v.segura) v.fase = 3; return 1;
      case 3:
        v.db += v.queda > 0 ? 100 * dt / v.queda : 100;
        if (v.db >= v.sustDb) { v.db = v.sustDb; v.fase = 4; }
        break;
      case 4: break;
      case 5:
        if (v.amp < 1) { v.db = -20 * Math.log10(Math.max(v.amp, 0.00002)); v.amp = 1; }
        v.db += 100 * dt / v.solta;
        break;
      case 6:
        v.kill -= dt / KILL_S;
        if (v.kill <= 0) { v.acabou = true; return 0; }
        return v.gk * v.kill;
    }
    if (v.db >= 96) { v.acabou = true; return 0; }
    return Math.pow(10, -v.db / 20);
  }

  despejar() {
    // devolve em ordem: o mais antigo primeiro (so aqui se cria memoria nova, quando o usuario pede)
    const p = this.diagPos, n = this.diagN;
    const L = new Float32Array(n), R = new Float32Array(n);
    L.set(this.diagL.subarray(p)); L.set(this.diagL.subarray(0, p), n - p);
    R.set(this.diagR.subarray(p)); R.set(this.diagR.subarray(0, p), n - p);
    const nb = n / 128, pb = p / 128;
    const ms = new Float32Array(nb), vz = new Uint16Array(nb);
    ms.set(this.blocoMs.subarray(pb)); ms.set(this.blocoMs.subarray(0, pb), nb - pb);
    vz.set(this.blocoVozes.subarray(pb)); vz.set(this.blocoVozes.subarray(0, pb), nb - pb);
    const notas = [], tot = Math.min(this.notaTotal, NOTAS_LOG);
    for (let j = 0; j < tot; j++) {
      const q = (this.notaPos - tot + j + NOTAS_LOG) % NOTAS_LOG;
      notas.push([this.notaF[q], this.notaI[q * 5], this.notaI[q * 5 + 1], this.notaI[q * 5 + 2], this.notaI[q * 5 + 3], MOTIVOS[this.notaI[q * 5 + 4]]]);
    }
    this.port.postMessage({ diag: true, L, R, ms, vz, fimFrame: currentFrame, notas, mudas: this.mudas }, [L.buffer, R.buffer, ms.buffer, vz.buffer]);
  }

  process(_, saidas) {
    const t0 = this.relogio();
    const L = saidas[0][0], R = saidas[0][1] || saidas[0][0], n = L.length;
    const nyq = sampleRate * 0.24;
    for (let i = 0; i < CANAIS; i++) {          // volume: rampa dentro do bloco; filtro: aproxima aos poucos
      const c = this.canais[i];
      c.v0 = c.volA; c.v1 = c.vol; c.volA = c.vol;
      c.filtroA += (c.filtro - c.filtroA) * 0.25;
      if (Math.abs(c.filtro - c.filtroA) < 1e-4) c.filtroA = c.filtro;
    }
    for (let i = this.vozes.length - 1; i >= 0; i--) {
      const v = this.vozes[i], c = this.canais[v.ch];
      const g0 = v.gAnt;
      const g1 = this.env(v, n);
      // ganho total = envelope x volume do canal, ambos em rampa ao longo do bloco
      const G0 = g0 * v.g * c.v0, G1 = g1 * v.g * c.v1;
      const dg = (G1 - G0) / n;
      let g = G0, vivo = true;
      if (v.osc) {
        const f = v.f * c.bend;
        let ph = v.ph, lp = v.lp;
        const corte = Math.min(0.5, v.f * 9);
        for (let j = 0; j < n; j++) {
          ph += f; if (ph >= 1) ph -= 1;
          lp += corte * ((2 * ph - 1) - lp);
          const s = lp * g; g += dg;
          L[j] += s * v.pl; R[j] += s * v.pr;
        }
        v.ph = ph; v.lp = lp;
      } else {
        const d = v.d, r = v.r, passo = v.passo * c.bend;
        const laco = r.laco === 1 || (r.laco === 3 && v.fase < 5);
        const li = r.li, lf = r.lf, tam = lf - li, ult = r.fim - 1, fadeIni = ult - FADE_FIM;
        // filtro passa-baixa (2 polos, Chamberlin) quando o som ou o knob Filtro pedem
        let fc = v.fc * c.filtroA;
        const usaFiltro = fc < 11500;
        let F = 0, Q = 1, s1 = v.s1, s2 = v.s2;
        if (usaFiltro) {
          fc = Math.max(30, Math.min(nyq, fc));
          F = 2 * Math.sin(Math.PI * fc / (sampleRate * 2));   // 2x sobreamostrado: estavel ate ~12 kHz
          Q = 1 / Math.max(0.5, v.fq * Math.pow(10, c.q / 20));
        }
        const pl = v.pl, pr = v.pr;
        let pos = v.pos;
        for (let j = 0; j < n; j++) {
          if (laco) { if (pos >= lf) pos -= tam * Math.floor((pos - li) / tam); }
          else if (pos >= ult) { vivo = false; break; }
          const p0 = pos | 0, fr = pos - p0;
          let p1 = p0 + 1;
          if (laco && p1 >= lf) p1 = li;
          let s = (d[p0] + (d[p1] - d[p0]) * fr) * 0.000030517578125;
          if (!laco && pos > fadeIni) s *= (ult - pos) / FADE_FIM;
          if (usaFiltro) {
            s2 += F * s1; let hp = s - s2 - Q * s1; s1 += F * hp;
            s2 += F * s1; hp = s - s2 - Q * s1; s1 += F * hp;
            s = s2;
          }
          s *= g; g += dg;
          L[j] += s * pl; R[j] += s * pr;
          pos += passo;
        }
        v.pos = pos;
        if (usaFiltro) {
          if (!(Math.abs(s1) < 1e6 && Math.abs(s2) < 1e6)) { s1 = 0; s2 = 0; }   // nunca explode
          if (Math.abs(s1) < 1e-20) s1 = 0;                                       // sem numeros minusculos (lentos)
          if (Math.abs(s2) < 1e-20) s2 = 0;
          v.s1 = s1; v.s2 = s2;
        }
      }
      v.gAnt = g1;
      if (!vivo || v.acabou) this.soltar(i);
    }
    let pico = this.pico;
    for (let j = 0; j < n; j++) { const a = Math.abs(L[j]); if (a > pico) pico = a; }
    this.pico = pico;
    const ativas = this.vozes.length;
    if (ativas > this.picoVozes) this.picoVozes = ativas;
    const dp = this.diagPos;
    this.diagL.set(L, dp); this.diagR.set(R, dp);
    const blocoMs = this.relogio() - t0;
    this.blocoMs[dp / 128] = blocoMs; this.blocoVozes[dp / 128] = ativas;
    this.diagPos = (dp + 128) % this.diagN;
    this.ms += blocoMs; if (blocoMs > this.msMax) this.msMax = blocoMs;
    if (++this.blocos >= 80) {
      const md = this.medida;   // o mesmo objeto sempre (a copia para o app e feita pelo navegador)
      md.vozes = ativas; md.picoVozes = this.picoVozes; md.pico = this.pico; md.roubos = this.roubos;
      md.carga = Math.round(this.ms / (80 * n / sampleRate * 1000) * 100); md.blocoMax = Math.round(this.msMax);
      md.mudas = this.mudas; md.ultimaMuda = this.ultimaMuda;
      this.port.postMessage(md);
      this.blocos = 0; this.pico = 0; this.picoVozes = ativas; this.roubos = 0; this.ms = 0; this.msMax = 0;
    }
    return true;
  }
}
registerProcessor('motor', Motor);
