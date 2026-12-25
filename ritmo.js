// Ouve a voz, descobre quando ela entra e sai, e avalia tempo e ritmo.
// A altura das notas serve só para separar voz de barulho; ela não conta na nota.
(function (root) {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mediana = v => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
  const PASSO = 0.01;

  // Há som periódico (voz) neste trecho? Método YIN simplificado.
  function temVoz(x, taxa) {
    const n = x.length >> 1, b = new Float32Array(n), sr = taxa / 2;
    for (let i = 0; i < n; i++) b[i] = (x[2 * i] + x[2 * i + 1]) / 2;
    const max = Math.min(Math.floor(sr / 75), n >> 1), min = Math.floor(sr / 1000), w = n - max;
    let soma = 0;
    for (let t = 1; t <= max; t++) {
      let s = 0;
      for (let i = 0; i < w; i++) { const q = b[i] - b[i + t]; s += q * q; }
      soma += s;
      if (t >= min && soma && s * t / soma < 0.2) return true;
    }
    return false;
  }

  // Transforma o áudio em quadros de 10 ms: {t: segundo do vídeo, v: voz?, db}
  class Ouvido {
    constructor(taxa) { this.taxa = taxa; this.niveis = []; }
    // buf: amostras mais recentes; novas: quantas chegaram desde a última vez; fim: tempo do vídeo na última amostra
    ouvir(buf, novas, fim, limiar) {
      const h = Math.round(this.taxa * PASSO), k = Math.min(Math.floor(novas / h), Math.floor(buf.length / h)), out = [];
      const voz = temVoz(buf.subarray(buf.length - 2048), this.taxa);
      for (let j = k; j > 0; j--) {
        const a = buf.length - j * h; let e = 0;
        for (let i = a; i < a + h; i++) e += buf[i] * buf[i];
        const r = Math.sqrt(e / h);
        this.niveis.push(r);
        // o fundo (música da caixa de som, conversa) sobe o limite, até certo ponto
        if (this.niveis.length % 50 === 0) {
          if (this.niveis.length > 2000) this.niveis.splice(0, this.niveis.length - 2000);
          this.fundo = [...this.niveis].sort((x, y) => x - y)[this.niveis.length >> 3];
        }
        const lim = Math.max(limiar, Math.min(2.2 * (this.fundo || 0), 5 * limiar));
        out.push({ t: fim - (j - 1) * PASSO, v: r > lim && voz, db: 20 * Math.log10(r + 1e-6) });
      }
      return out;
    }
  }

  // Trechos cantados [início, fim]; pausas curtas não separam frases.
  function frases(q) {
    const out = [];
    let a = null, u = 0;
    const fecha = () => { if (a != null && u - a >= 0.12) out.push([a, u]); a = null; };
    for (const x of q) {
      if (a != null && (x.t - u > 0.28 || x.t < u - 0.5)) fecha();
      if (x.v) { if (a == null) a = x.t; u = x.t; }
    }
    fecha();
    return out;
  }

  // Ataques de sílaba: subida rápida de volume dentro da voz.
  function silabas(q) {
    const out = [];
    let antes = -9;
    for (let i = 6; i < q.length; i++) {
      if (!q[i].v || q[i].t - q[i - 6].t > 0.12) continue;
      let min = 99;
      for (let j = i - 6; j < i; j++) min = Math.min(min, q[j].v ? q[j].db : q[j].db - 6);
      if (q[i].db - min > 5 && q[i].t - antes > 0.13) { out.push(q[i].t); antes = q[i].t; }
    }
    return out;
  }

  // As sílabas caem em um pulso constante? Procura um único pulso para a música toda.
  function pulso(s) {
    const jan = [];
    for (const t of s) { const k = Math.floor((t - s[0]) / 16); (jan[k] = jan[k] || []).push(t); }
    const J = jan.filter(j => j && j.length >= 8), N = J.reduce((n, j) => n + j.length, 0);
    if (N < 16) return null;
    let melhor = 0, periodo = 0;
    for (let g = 0.2; g < 0.62; g += g * g / 64) {
      let r = 0;
      for (const j of J) {
        let x = 0, y = 0;
        for (const t of j) { const a = 2 * Math.PI * t / g; x += Math.cos(a); y += Math.sin(a); }
        r += Math.hypot(x, y);
      }
      if (r / N > melhor) { melhor = r / N; periodo = g; }
    }
    const acaso = 0.9 / Math.sqrt(N / J.length) + 0.09;   // o que sílabas soltas ao acaso conseguiriam
    return { valor: Math.pow(clamp((melhor - acaso) / (0.52 - acaso)), 0.7), periodo };
  }

  const credito = d => 1 - clamp((Math.abs(d) - 0.18) / 0.5);
  function perto(v, x) {          // elemento de v (ordenado) mais próximo de x
    let a = 0, b = v.length;
    while (a < b) { const m = (a + b) >> 1; v[m] < x ? a = m + 1 : b = m; }
    return a && (a === v.length || x - v[a - 1] < v[a] - x) ? v[a - 1] : v[a];
  }

  // Compara as entradas esperadas com as cantadas.
  function entradas(ini, F, S) {
    const E = F.map(f => f[0]);
    const erros = ini.map(x => {
      const d = perto(E, x) - x, meio = F.some(f => f[0] < x - 0.5 && f[1] > x + 0.3);
      if (Math.abs(d) <= 0.7 || !meio || !S.length) return { d, peso: 1 };
      return { d: perto(S, x) - x, peso: 0.6 };   // emendou uma frase na outra
    });
    const claros = erros.filter(e => e.peso === 1 && Math.abs(e.d) < 0.7).map(e => e.d);
    const atraso = claros.length >= 4 ? mediana(claros) : 0;
    const demora = clamp(atraso, -0.2, 0.2);      // demora normal do celular não tira ponto
    return { valor: erros.reduce((s, e) => s + e.peso * credito(e.d - demora), 0) / erros.length, atraso, demora };
  }

  // A letra foi sincronizada com a gravação original; acha quanto o vídeo está deslocado.
  function deslocamento(ini, F) {
    const E = F.map(f => f[0]);
    if (E.length < 8 || ini.length < 8) return null;
    let melhor = { valor: 0, off: 0 };
    for (let off = -30; off <= 45; off += 0.05) {
      const v = ini.map(x => x + off).filter(x => x >= E[0] - 1 && x <= E[E.length - 1] + 1);
      if (v.length < 8) continue;
      // conta nos dois sentidos, para que poucas linhas não encaixem por sorte
      const ida = v.reduce((s, x) => s + credito((perto(E, x) - x) * 1.4), 0) / v.length;
      const volta = E.reduce((s, x) => s + credito((perto(v, x) - x) * 1.4), 0) / E.length;
      const valor = 0.7 * ida + 0.3 * volta;
      if (valor > melhor.valor) melhor = { valor, off };
    }
    return melhor.valor >= 0.6 ? melhor : null;
  }

  // ref: {tipo:'mao', seg:[[a,b]]} | {tipo:'letra', ini:[..], off?} | null
  function avaliar(q, ref) {
    const F = frases(q), cantado = F.reduce((s, f) => s + f[1] - f[0], 0);
    if (!q.length || F.length < 3 || cantado < 5) return null;
    const S = silabas(q), a = q[0].t, b = q[q.length - 1].t, p = pulso(S);
    const out = { ritmo: p && p.valor };
    let ini = null, seg = null;
    if (ref && ref.tipo === 'mao') { seg = ref.seg.filter(s => s[0] >= a && s[0] < b - 0.5); ini = seg.map(s => s[0]); }
    if (ref && ref.tipo === 'letra') {
      let off = ref.off;
      if (off == null) { const d = deslocamento(ref.ini, F); if (d) off = out.off = d.off; }
      if (off != null) ini = ref.ini.map(x => x + off).filter(x => x >= a && x < b - 0.5);
    }
    if (ini && ini.length >= 3) {
      const e = entradas(ini, F, S);
      out.entradas = e.valor; out.atraso = e.atraso;
      if (seg) {
        let dentro = 0;
        for (const f of F) for (const s of seg) dentro += Math.max(0, Math.min(f[1] - e.demora, s[1]) - Math.max(f[0] - e.demora, s[0]));
        const esp = seg.reduce((s, x) => s + Math.min(x[1], b) - x[0], 0);
        out.encaixe = clamp((2 * dentro / (cantado + esp) - 0.5) / 0.38);
      }
    }
    const partes = [[out.entradas, 0.5], [out.encaixe, 0.25], [out.ritmo, 0.25]].filter(x => x[0] != null);
    if (!partes.length) return null;
    const peso = partes.reduce((s, x) => s + x[1], 0);
    out.nota = Math.round(100 * partes.reduce((s, x) => s + x[0] * x[1], 0) / peso);
    for (const k of ['entradas', 'encaixe', 'ritmo']) if (out[k] != null) out[k] = Math.round(100 * out[k]);
    return out;
  }

  // Guarda apenas os tempos das linhas de um arquivo LRC, nunca o texto.
  function temposLRC(lrc) {
    const v = [];
    for (const l of String(lrc || '').split('\n')) {
      const m = /^((?:\[\d+:\d+(?:[.:]\d+)?\])+)\s*(.*)$/.exec(l.trim());
      if (m && /[\p{L}\p{N}]/u.test(m[2])) for (const x of m[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) v.push(+(x[1] * 60 + +x[2] + (x[3] ? +('0.' + x[3]) : 0)).toFixed(2));
    }
    return v.sort((a, b) => a - b);
  }
  const limparTitulo = t => String(t || '').replace(/[([{][^)\]}]*[)\]}]/g, ' ').replace(/\b(karaok[eê]|videok[eê]|playback|instrumental|official|oficial|lyrics?|com letra|vers[aã]o|version|full|hd|4k|cover)(?![\p{L}])/giu, ' ').replace(/[|\-–—_/•#"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
  const idVideo = s => {
    s = String(s || '').trim();
    const r = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/.exec(s);
    return r ? r[1] : /^[\w-]{11}$/.test(s) ? s : null;
  };
  root.Ritmo = { Ouvido, frases, silabas, avaliar, temposLRC, limparTitulo, idVideo, mediana, perto };
  if (typeof module !== 'undefined') module.exports = root.Ritmo;
})(typeof self !== 'undefined' ? self : globalThis);
