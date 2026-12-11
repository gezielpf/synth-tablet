// Caminho do som no navegador: motor (AudioWorklet) -> reverb -> equalizador -> volume geral -> limitador.
// Tambem guarda os arquivos de som carregados na memoria do motor.
export class Som {
  constructor() {
    this.ctx = null; this.motor = null;
    this.bancos = new Map();          // nome do arquivo -> { id, mb, usado }
    this.carregando = new Map();      // nome -> Promise
    this.proxId = 1;
    this.limiteMb = 2500;
    this.medidor = { vozes: 0, picoVozes: 0, pico: 0, roubos: 0 };
    this.aoMedir = null;
  }

  async iniciar(latencia) {
    const ctx = this.ctx = new AudioContext({ latencyHint: latencia === 'minima' ? 0 : latencia === 'seguro' ? 'balanced' : latencia === 'maximo' ? 'playback' : 'interactive', sampleRate: 48000 });
    await ctx.audioWorklet.addModule('motor.js?v=6');
    const motor = this.motor = new AudioWorkletNode(ctx, 'motor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    motor.port.onmessage = (e) => {
      if (e.data.diag) { if (this.aoDiag) { this.aoDiag(e.data); this.aoDiag = null; } return; }
      this.medidor = e.data; this.relatos = (this.relatos || 0) + 1; if (this.aoMedir) this.aoMedir(e.data);
    };

    this.seco = ctx.createGain();
    this.molhado = ctx.createGain(); this.molhado.gain.value = 0;
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulso(1.8);
    this.graves = ctx.createBiquadFilter(); this.graves.type = 'lowshelf'; this.graves.frequency.value = 200;
    this.medios = ctx.createBiquadFilter(); this.medios.type = 'peaking'; this.medios.frequency.value = 1000; this.medios.Q.value = 0.8;
    this.agudos = ctx.createBiquadFilter(); this.agudos.type = 'highshelf'; this.agudos.frequency.value = 4000;
    this.geral = ctx.createGain(); this.geral.gain.value = 0.5;
    const lim = this.limitador = ctx.createDynamicsCompressor();      // segura picos sem cortar
    lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.25;

    motor.connect(this.seco); motor.connect(this.reverb); this.reverb.connect(this.molhado);
    this.seco.connect(this.graves); this.molhado.connect(this.graves);
    this.graves.connect(this.medios); this.medios.connect(this.agudos); this.agudos.connect(this.geral);
    this.geral.connect(lim); lim.connect(ctx.destination);

    this.clique = ctx.createGain(); this.clique.gain.value = 0.6; this.clique.connect(lim);   // metronomo
    await ctx.resume();
  }

  impulso(seg) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seg), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);              // ruido mais escuro
        d[i] = lp * Math.pow(1 - t, 2.2) * (i < 480 ? i / 480 : 1);
      }
    }
    return b;
  }

  // falhas de som contadas pelo proprio Chrome (quando o tablet nao entregou o som a tempo)
  falhas() {
    const st = this.ctx && this.ctx.playoutStats;
    if (!st || typeof st.fallbackFramesEvents !== 'number') return null;
    if (this.falhas0 === undefined) this.falhas0 = st.fallbackFramesEvents;
    return st.fallbackFramesEvents - this.falhas0;
  }

  pedirDiagnostico() {
    return new Promise((ok) => { this.aoDiag = ok; this.post({ t: 'diag' }); });
  }

  post(m, transf) { if (this.motor) this.motor.port.postMessage(m, transf || []); }

  atrasoMs() {
    if (!this.ctx) return 0;
    return Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000);
  }

  setGeral(v) { this.geral.gain.setTargetAtTime(Math.pow(v / 127, 2) * 0.9, this.ctx.currentTime, 0.02); }
  setReverb(v) { this.molhado.gain.setTargetAtTime(v / 127 * 0.45, this.ctx.currentTime, 0.05); }
  setEq(nome, db) {
    const f = { Graves: this.graves, Medios: this.medios, Agudos: this.agudos }[nome];
    if (f) f.gain.setTargetAtTime(db, this.ctx.currentTime, 0.03);
  }

  bip(quando, forte) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = forte ? 1760 : 1175;
    g.gain.setValueAtTime(0, quando);
    g.gain.linearRampToValueAtTime(forte ? 0.9 : 0.55, quando + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, quando + 0.06);
    o.connect(g); g.connect(this.clique); o.start(quando); o.stop(quando + 0.08);
  }

  // ---- arquivos de som na memoria do motor
  mbUsados() { let t = 0; for (const b of this.bancos.values()) t += b.mb; return t; }

  // garante o arquivo na memoria; 'emUso' = nomes que nao podem sair para abrir espaco
  async garantir(nome, sf, emUso) {
    const b = this.bancos.get(nome);
    if (b) { b.usado = performance.now(); return b.id; }
    if (this.carregando.has(nome)) return this.carregando.get(nome);
    const p = (async () => {
      const mb = sf.bytesAmostras / 1048576;
      // abre espaco tirando arquivos que nenhuma familia esta usando, dos mais antigos
      const livres = [...this.bancos.entries()].filter(([n]) => !emUso.has(n)).sort((a, b) => a[1].usado - b[1].usado);
      while (this.mbUsados() + mb > this.limiteMb && livres.length) {
        const [n, x] = livres.shift();
        this.post({ t: 'tirar', id: x.id });
        this.bancos.delete(n);
      }
      const buf = await sf.lerAmostras();
      const id = this.proxId++;
      this.post({ t: 'banco', id, buf }, [buf]);
      this.bancos.set(nome, { id, mb, usado: performance.now() });
      return id;
    })();
    this.carregando.set(nome, p);
    try { return await p; } finally { this.carregando.delete(nome); }
  }

  tirar(nome) {
    const b = this.bancos.get(nome);
    if (!b) return;
    this.post({ t: 'tirar', id: b.id });
    this.bancos.delete(nome);
  }
}
