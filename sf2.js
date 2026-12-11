// Leitor de arquivos SF2 (SoundFont 2). Le so o necessario do arquivo:
// a tabela de timbres inteira e as amostras como um bloco unico de 16 bits.
const GEN_DEFAULT = (() => {
  const g = new Int32Array(61);
  for (const i of [21, 23, 25, 26, 27, 28, 30, 33, 34, 35, 36, 38]) g[i] = -12000;
  g[8] = 13500; g[46] = -1; g[47] = -1; g[56] = 100; g[58] = -1;
  return g;
})();
// geradores que so valem dentro do instrumento (nao se somam no nivel do timbre)
const SO_INSTRUMENTO = new Set([0, 1, 2, 3, 4, 12, 45, 46, 47, 50, 54, 57, 58, 41, 53, 43, 44]);

function texto(dv, off, n) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = dv.getUint8(off + i);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

export async function abrirSf2(blob) {
  const cab = new DataView(await blob.slice(0, 12).arrayBuffer());
  if (texto(cab, 0, 4) !== 'RIFF' || texto(cab, 8, 4) !== 'sfbk') throw new Error('Este arquivo nao e um SF2 valido.');
  const fim = Math.min(blob.size, cab.getUint32(4, true) + 8);
  let pos = 12, smplOff = -1, smplLen = 0, pdta = null, versao = 2;
  while (pos + 8 <= fim) {
    const h = new DataView(await blob.slice(pos, pos + 12).arrayBuffer());
    const id = texto(h, 0, 4), len = h.getUint32(4, true);
    if (id === 'LIST') {
      const tipo = texto(h, 8, 4);
      if (tipo === 'INFO') {
        const info = new DataView(await blob.slice(pos + 12, pos + 8 + Math.min(len, 64)).arrayBuffer());
        if (texto(info, 0, 4) === 'ifil') versao = info.getUint16(8, true);
      } else if (tipo === 'sdta') {
        let p = pos + 12;
        const f = pos + 8 + len;
        while (p + 8 <= f) {
          const s = new DataView(await blob.slice(p, p + 8).arrayBuffer());
          const sid = texto(s, 0, 4), sl = s.getUint32(4, true);
          if (sid === 'smpl') { smplOff = p + 8; smplLen = sl; }
          p += 8 + sl + (sl & 1);
        }
      } else if (tipo === 'pdta') {
        pdta = new DataView(await blob.slice(pos + 12, pos + 8 + len).arrayBuffer());
      }
    }
    pos += 8 + len + (len & 1);
  }
  if (versao >= 3) throw new Error('Arquivo SF3 (comprimido): este app so abre SF2.');
  if (!pdta || smplOff < 0) throw new Error('SF2 sem amostras ou sem tabela de timbres.');
  const ch = {};
  for (let p = 0; p + 8 <= pdta.byteLength;) {
    const id = texto(pdta, p, 4), len = pdta.getUint32(p + 4, true);
    ch[id] = { off: p + 8, len };
    p += 8 + len + (len & 1);
  }
  for (const k of ['phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) if (!ch[k]) throw new Error('SF2 incompleto (falta ' + k + ').');
  const u16 = (o) => pdta.getUint16(o, true), i16 = (o) => pdta.getInt16(o, true), u32 = (o) => pdta.getUint32(o, true);

  const amostras = [];
  for (let i = 0, n = ch.shdr.len / 46 - 1; i < n; i++) {
    const o = ch.shdr.off + i * 46;
    amostras.push({
      ini: u32(o + 20), fim: u32(o + 24), li: u32(o + 28), lf: u32(o + 32), taxa: u32(o + 36) || 44100,
      nota: pdta.getUint8(o + 40), corr: pdta.getInt8(o + 41), tipo: u16(o + 44),
    });
  }
  // zonas de um cabecalho (timbre ou instrumento): lista de {g:Map, alvo}
  function zonas(bag, gen, de, ate, terminal) {
    const out = []; let global = null;
    for (let b = de; b < ate; b++) {
      const g0 = u16(ch[bag].off + b * 4), g1 = u16(ch[bag].off + (b + 1) * 4);
      const g = new Map(); let alvo = -1;
      for (let k = g0; k < g1; k++) {
        const o = ch[gen].off + k * 4, op = u16(o);
        if (op === 43 || op === 44) g.set(op, [pdta.getUint8(o + 2), pdta.getUint8(o + 3)]);
        else if (op === terminal) { alvo = u16(o + 2); break; }
        else g.set(op, i16(o + 2));
      }
      if (alvo < 0) { if (b === de) global = g; continue; }
      out.push({ g, alvo });
    }
    return { out, global };
  }
  const nInst = ch.inst.len / 22 - 1;
  const instCache = new Map();
  function instrumento(i) {
    if (instCache.has(i)) return instCache.get(i);
    const o = ch.inst.off + i * 22;
    const z = zonas('ibag', 'igen', u16(o + 20), u16(o + 42), 53);
    const lista = z.out.map(({ g, alvo }) => {
      const v = new Map(z.global || []);
      for (const [k, x] of g) v.set(k, x);
      return { v, amostra: alvo };
    });
    instCache.set(i, lista);
    return lista;
  }
  const timbres = [];
  for (let i = 0, n = ch.phdr.len / 38 - 1; i < n; i++) {
    const o = ch.phdr.off + i * 38;
    timbres.push({ nome: texto(pdta, o, 20) || ('Timbre ' + i), prog: u16(o + 20), banco: u16(o + 22), b0: u16(o + 24), b1: u16(o + 62) });
  }
  timbres.sort((a, b) => a.banco - b.banco || a.prog - b.prog);

  function regioes(t) {
    const z = zonas('pbag', 'pgen', t.b0, t.b1, 41);
    const regs = [];
    for (const { g, alvo } of z.out) {
      if (alvo >= nInst) continue;
      const pg = new Map(z.global || []);
      for (const [k, x] of g) pg.set(k, x);
      const pk = pg.get(43) || [0, 127], pv = pg.get(44) || [0, 127];
      for (const { v, amostra } of instrumento(alvo)) {
        const s = amostras[amostra];
        if (!s || (s.tipo & 0x8000)) continue;   // amostra em ROM: nao existe no arquivo
        const ik = v.get(43) || [0, 127], iv = v.get(44) || [0, 127];
        const k0 = Math.max(pk[0], ik[0]), k1 = Math.min(pk[1], ik[1]);
        const v0 = Math.max(pv[0], iv[0]), v1 = Math.min(pv[1], iv[1]);
        if (k0 > k1 || v0 > v1) continue;
        const G = (n) => {
          let x = v.has(n) ? v.get(n) : GEN_DEFAULT[n];
          if (!SO_INSTRUMENTO.has(n) && pg.has(n)) x += pg.get(n);
          return x;
        };
        const seg = (n) => { const tc = Math.max(-12000, Math.min(8000, G(n))); return tc <= -12000 ? 0 : Math.pow(2, tc / 1200); };
        const ini = s.ini + G(0) + 32768 * G(4), fim = s.fim + G(1) + 32768 * G(12);
        const li = s.li + G(2) + 32768 * G(45), lf = s.lf + G(3) + 32768 * G(50);
        if (fim - ini < 8) continue;
        const modo = G(54) & 3;
        const raiz = G(58) >= 0 ? G(58) : (s.nota <= 127 ? s.nota : 60);
        regs.push({
          k0, k1, v0, v1, ini, fim, li, lf,
          laco: (modo === 1 || modo === 3) && lf - li >= 8 && li >= ini && lf <= fim ? modo : 0,
          taxa: s.taxa, raiz, afin: G(51) * 100 + G(52) + s.corr, escala: G(56),
          nota: G(46), forca: G(47),
          aten: Math.max(0, G(48)) * 0.04,          // dB (mesma escala do FluidSynth)
          pan: Math.max(-500, Math.min(500, G(17))) / 500,
          espera: seg(33), ataque: seg(34), segura: seg(35), queda: seg(36),
          sustDb: Math.max(0, Math.min(1440, G(37))) / 10, solta: seg(38),
          excl: G(57),
          fc: 8.176 * Math.pow(2, Math.max(1500, Math.min(13500, G(8))) / 1200),   // Hz
          fq: 0.707 * Math.pow(10, Math.max(0, Math.min(960, G(9))) / 200),
        });
      }
    }
    return regs;
  }
  return {
    timbres, regioes, nAmostras: amostras.length, bytesAmostras: smplLen, versao,
    lerAmostras: () => blob.slice(smplOff, smplOff + (smplLen & ~1)).arrayBuffer(),
  };
}
