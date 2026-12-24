// Detecção de altura da voz e cálculo da nota. Sem dependências.
(function (root) {
  const NOTAS = ['Dó', 'Dó♯', 'Ré', 'Ré♯', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Sol♯', 'Lá', 'Lá♯', 'Si'];
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mod = (a, n) => ((a % n) + n) % n;
  const mediana = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

  // Método YIN. Devolve a altura em semitons MIDI (69 = Lá 440 Hz) ou null.
  function detectar(entrada, taxa, limiar) {
    let e = 0;
    for (const x of entrada) e += x * x;
    if (Math.sqrt(e / entrada.length) < limiar) return null;
    // metade da taxa já basta para voz e custa 4x menos
    const n = entrada.length >> 1, b = new Float32Array(n), sr = taxa / 2;
    for (let i = 0; i < n; i++) b[i] = (entrada[2 * i] + entrada[2 * i + 1]) / 2;
    const max = Math.min(Math.floor(sr / 75), n >> 1), min = Math.floor(sr / 1000), w = n - max;
    const d = new Float32Array(max + 1);
    d[0] = 1;
    let soma = 0;
    for (let t = 1; t <= max; t++) {
      let s = 0;
      for (let i = 0; i < w; i++) { const q = b[i] - b[i + t]; s += q * q; }
      soma += s;
      d[t] = soma ? s * t / soma : 1;
    }
    for (let t = min; t < max; t++) {
      if (d[t] < 0.15) {
        while (t + 1 < max && d[t + 1] < d[t]) t++;
        const a = d[t - 1], c = d[t + 1], den = a + c - 2 * d[t];
        const f = sr / (t + (den ? (a - c) / (2 * den) : 0));
        return 69 + 12 * Math.log2(f / 440);
      }
    }
    return null;
  }

  // Junta leituras [{t, m}] (t em segundos) em notas sustentadas.
  function notas(q) {
    const out = [];
    let g = [];
    const fecha = () => {
      if (g.length > 3 && g[g.length - 1].t - g[0].t >= 0.15) {
        const m = mediana(g.map(x => x.m));
        out.push({ m, dur: g[g.length - 1].t - g[0].t, osc: g.reduce((s, x) => s + Math.abs(x.m - m), 0) / g.length });
      }
      g = [];
    };
    for (const x of q) {
      if (x.m == null) { fecha(); continue; }
      if (g.length && (Math.abs(x.m - mediana(g.slice(-5).map(y => y.m))) > 0.7 || x.t - g[g.length - 1].t > 0.25)) fecha();
      g.push(x);
    }
    fecha();
    return out;
  }

  // Desvio médio (em semitons) entre a voz e a grade de notas: a gravação pode não estar em Lá 440.
  function desvioGeral(ns) {
    let x = 0, y = 0;
    for (const n of ns) { const a = 2 * Math.PI * n.m; x += n.dur * Math.cos(a); y += n.dur * Math.sin(a); }
    return Math.atan2(y, x) / (2 * Math.PI);
  }

  function pontuar(q, tocado) {
    const ns = notas(q), total = ns.reduce((s, n) => s + n.dur, 0);
    if (ns.length < 5 || total < 5) return null;
    const off = desvioGeral(ns), media = f => ns.reduce((s, n) => s + n.dur * f(n), 0) / total;
    const erro = n => { const r = n.m - off; return Math.abs(r - Math.round(r)); };
    const afinacao = media(n => 1 - clamp((erro(n) - 0.08) / 0.32));
    const firmeza = media(n => 1 - clamp((n.osc - 0.12) / 0.35));
    const classe = new Array(12).fill(0);
    for (const n of ns) classe[mod(Math.round(n.m - off), 12)] += n.dur;
    let melhor = 0;
    for (let k = 0; k < 12; k++) melhor = Math.max(melhor, [0, 2, 4, 5, 7, 9, 11].reduce((s, g) => s + classe[(k + g) % 12], 0));
    const tom = clamp((melhor / total - 0.65) / 0.3);
    const presenca = clamp(total / (Math.max(tocado, 1) * 0.3));
    const base = 0.5 * afinacao + 0.25 * tom + 0.25 * firmeza;
    const p = x => Math.round(100 * x);
    return { nota: p(base * (0.4 + 0.6 * presenca)), afinacao: p(afinacao), tom: p(tom), firmeza: p(firmeza), presenca: p(presenca), desvio: off };
  }

  const nome = m => NOTAS[mod(Math.round(m), 12)];
  const idVideo = s => {
    s = String(s || '').trim();
    const r = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/.exec(s);
    return r ? r[1] : /^[\w-]{11}$/.test(s) ? s : null;
  };
  root.Voz = { detectar, notas, pontuar, nome, idVideo };
  if (typeof module !== 'undefined') module.exports = root.Voz;
})(typeof self !== 'undefined' ? self : globalThis);
