// Motor estatístico — roda inteiro no navegador sobre o histórico oficial.
import { comb } from './config.js';

const PRIMOS = new Set([2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97]);
export const ehPrimo = (n) => PRIMOS.has(n);

export function percentil(ordenado, p) {
  if (!ordenado.length) return 0;
  const i = (ordenado.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return ordenado[lo] + (ordenado[hi] - ordenado[lo]) * (i - lo);
}

/** Maior sequência de números consecutivos num jogo ordenado. */
export function maiorSequencia(jogo) {
  const s = [...jogo].sort((a, b) => a - b);
  let max = 1, cur = 1;
  for (let i = 1; i < s.length; i++) {
    cur = s[i] === s[i - 1] + 1 ? cur + 1 : 1;
    if (cur > max) max = cur;
  }
  return s.length ? max : 0;
}

export function linhaDe(cfg, n) { return Math.floor((n - cfg.min) / cfg.colunas); }

/** Quantas linhas distintas do volante o jogo ocupa. */
export function linhasOcupadas(cfg, jogo) { return new Set(jogo.map((n) => linhaDe(cfg, n))).size; }

/** CDF qui-quadrado (aprox. Wilson–Hilferty) → p-valor. */
function pValorQui2(x, k) {
  if (k <= 0) return 1;
  const z = (Math.cbrt(x / k) - (1 - 2 / (9 * k))) / Math.sqrt(2 / (9 * k));
  return 1 - normalCDF(z);
}
function normalCDF(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Expande sorteios em "conjuntos" (Dupla Sena tem 2 sorteios por concurso). */
export function conjuntos(cfg, sorteios) {
  const out = [];
  for (const s of sorteios) {
    if (s.dezenas?.length) out.push({ concurso: s.concurso, dezenas: s.dezenas });
    if (cfg.duplo && s.dezenas2?.length) out.push({ concurso: s.concurso, dezenas: s.dezenas2, segundo: true });
  }
  return out;
}

export function analisar(cfg, todos, janela = 0) {
  const sorteios = janela > 0 ? todos.slice(-janela) : todos;
  const conj = conjuntos(cfg, sorteios);
  const N = conj.length;
  const universo = [];
  for (let n = cfg.min; n <= cfg.max; n++) universo.push(n);

  if (cfg.colunasSS) return analisarSuperSete(cfg, sorteios);

  const freq = {}, atraso = {}, atrasoMax = {}, ultimaVez = {}, quente10 = {}, quente30 = {};
  universo.forEach((n) => { freq[n] = 0; atrasoMax[n] = 0; ultimaVez[n] = -1; quente10[n] = 0; quente30[n] = 0; });

  const pares = new Map();
  const dist = { pares: {}, soma: [], primos: {}, seq: {}, repetidas: {}, linhas: {} };
  let anterior = null;

  conj.forEach((c, i) => {
    const d = c.dezenas;
    for (const n of d) {
      if (freq[n] === undefined) continue;
      freq[n]++;
      const gap = i - ultimaVez[n] - 1;
      if (gap > atrasoMax[n]) atrasoMax[n] = gap;
      ultimaVez[n] = i;
      if (i >= N - 10) quente10[n]++;
      if (i >= N - 30) quente30[n]++;
    }
    if (d.length <= 20) {
      for (let a = 0; a < d.length; a++) for (let b = a + 1; b < d.length; b++) {
        const k = d[a] < d[b] ? `${d[a]}-${d[b]}` : `${d[b]}-${d[a]}`;
        pares.set(k, (pares.get(k) || 0) + 1);
      }
    }
    const nPares = d.filter((x) => x % 2 === 0).length;
    dist.pares[nPares] = (dist.pares[nPares] || 0) + 1;
    dist.soma.push(d.reduce((a, b) => a + b, 0));
    const np = d.filter(ehPrimo).length;
    dist.primos[np] = (dist.primos[np] || 0) + 1;
    const sq = maiorSequencia(d);
    dist.seq[sq] = (dist.seq[sq] || 0) + 1;
    const li = linhasOcupadas(cfg, d);
    dist.linhas[li] = (dist.linhas[li] || 0) + 1;
    if (anterior && !c.segundo) {
      const set = new Set(anterior);
      const r = d.filter((x) => set.has(x)).length;
      dist.repetidas[r] = (dist.repetidas[r] || 0) + 1;
    }
    if (!c.segundo) anterior = d;
  });

  universo.forEach((n) => {
    atraso[n] = ultimaVez[n] < 0 ? N : N - 1 - ultimaVez[n];
    if (atraso[n] > atrasoMax[n]) atrasoMax[n] = atraso[n];
  });

  const p = cfg.sorteadas / universo.length;
  const esperado = N * p;
  const dp = Math.sqrt(N * p * (1 - p)) || 1;
  const z = {};
  let qui2 = 0;
  universo.forEach((n) => {
    z[n] = (freq[n] - esperado) / dp;
    qui2 += esperado ? ((freq[n] - esperado) ** 2) / esperado : 0;
  });
  // as dezenas de um concurso saem sem reposição, o que reduz a variância: sem essa
  // correção o qui-quadrado fica subestimado (2,4x na Lotofácil) e o p-valor, inflado.
  qui2 *= (universo.length - 1) / (universo.length - cfg.sorteadas);
  const pValor = pValorQui2(qui2, universo.length - 1);
  const maiorDesvio = esperado ? Math.max(...universo.map((n) => Math.abs(freq[n] - esperado))) / esperado : 0;

  const somaOrd = [...dist.soma].sort((a, b) => a - b);
  const faixaCentral = (hist, cobertura = 0.8) => {
    // menor intervalo contíguo de valores que cobre `cobertura` dos concursos
    const ks = Object.keys(hist).map(Number).sort((a, b) => a - b);
    const total = ks.reduce((s, k) => s + hist[k], 0) || 1;
    let melhor = [ks[0], ks[ks.length - 1]], larg = Infinity;
    for (let i = 0; i < ks.length; i++) {
      let acc = 0;
      for (let j = i; j < ks.length; j++) {
        acc += hist[ks[j]];
        if (acc / total >= cobertura) {
          if (ks[j] - ks[i] < larg) { larg = ks[j] - ks[i]; melhor = [ks[i], ks[j]]; }
          break;
        }
      }
    }
    return melhor;
  };

  const topPares = [...pares.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
    .map(([k, v]) => ({ par: k.split('-').map(Number), vezes: v }));

  const ultimo = sorteios[sorteios.length - 1];
  return {
    tipo: 'padrao', N, concursos: sorteios.length, universo, freq, atraso, atrasoMax, quente10, quente30,
    esperado, z, qui2, pValor, maiorDesvio, topPares, dist, ultimo,
    faixas: {
      soma: [Math.round(percentil(somaOrd, 0.1)), Math.round(percentil(somaOrd, 0.9))],
      pares: faixaCentral(dist.pares),
      primos: faixaCentral(dist.primos),
      seq: faixaCentral(dist.seq, 0.9),
      linhas: faixaCentral(dist.linhas, 0.9),
      repetidas: Object.keys(dist.repetidas).length ? faixaCentral(dist.repetidas) : null,
    },
    somaMedia: dist.soma.reduce((a, b) => a + b, 0) / (dist.soma.length || 1),
    combinacoesPossiveis: comb(universo.length, cfg.sorteadas),
    trevos: cfg.trevos ? analisarTrevos(cfg, sorteios) : null,
    extras: cfg.extra ? analisarExtra(cfg, sorteios) : null,
    jaSorteados: new Set(conj.map((c) => [...c.dezenas].sort((a, b) => a - b).join(','))),
  };
}

function analisarTrevos(cfg, sorteios) {
  const freq = {}, atraso = {};
  for (let t = cfg.trevos.min; t <= cfg.trevos.max; t++) { freq[t] = 0; atraso[t] = sorteios.length; }
  sorteios.forEach((s, i) => (s.trevos || []).forEach((t) => {
    if (freq[t] === undefined) return;
    freq[t]++; atraso[t] = sorteios.length - 1 - i;
  }));
  return { freq, atraso };
}

/** A Caixa escreve o mesmo time de várias formas ("SÃO PAULO/SP", "SAO PAULO       /SP"). */
export function chaveExtra(nome) {
  return String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]|\s/g, '').toUpperCase();
}

export function nomeExtra(nome) {
  return String(nome ?? '').replace(/\s+/g, ' ').replace(/ ?\/ ?/g, '/').trim();
}

function analisarExtra(cfg, sorteios) {
  const campo = cfg.extra === 'time' ? 'time' : 'mes';
  const grupos = new Map();
  const acentos = (s) => s.normalize('NFD').length - s.length;
  sorteios.forEach((s, i) => {
    if (!s[campo]) return;
    const nome = nomeExtra(s[campo]);
    const k = chaveExtra(nome);
    const g = grupos.get(k) || { nome, vezes: 0, ultima: i };
    if (acentos(nome) > acentos(g.nome)) g.nome = nome;
    g.vezes++;
    g.ultima = i;
    grupos.set(k, g);
  });
  return [...grupos.values()].map(({ nome, vezes, ultima }) => ({ nome, vezes, atraso: sorteios.length - 1 - ultima }))
    .sort((a, b) => b.vezes - a.vezes);
}

function analisarSuperSete(cfg, sorteios) {
  const colunas = Array.from({ length: 7 }, () => {
    const o = { freq: {}, atraso: {} };
    for (let d = 0; d <= 9; d++) { o.freq[d] = 0; o.atraso[d] = sorteios.length; }
    return o;
  });
  sorteios.forEach((s, i) => (s.dezenas || []).slice(0, 7).forEach((d, c) => {
    if (colunas[c].freq[d] === undefined) return;
    colunas[c].freq[d]++;
    colunas[c].atraso[d] = sorteios.length - 1 - i;
  }));
  let qui2 = 0;
  const esp = sorteios.length / 10;
  colunas.forEach((c) => Object.values(c.freq).forEach((f) => { qui2 += esp ? (f - esp) ** 2 / esp : 0; }));
  return {
    tipo: 'supersete', N: sorteios.length, concursos: sorteios.length, colunas, qui2,
    pValor: pValorQui2(qui2, 63), esperado: esp, ultimo: sorteios[sorteios.length - 1],
  };
}

/** Conta acertos de um jogo num sorteio (considera Super Sete por coluna). */
// jogo = { dezenas: [...], trevos?: [...], colunas?: [[...] x7], extra?: string }
export function acertos(cfg, jogo, sorteio, segundo = false) {
  if (cfg.colunasSS) {
    return sorteio.dezenas.slice(0, 7).reduce((acc, d, c) => acc + ((jogo.colunas?.[c] || []).includes(d) ? 1 : 0), 0);
  }
  const s = new Set(segundo ? sorteio.dezenas2 || [] : sorteio.dezenas);
  return jogo.dezenas.filter((n) => s.has(n)).length;
}

export function acertosTrevos(jogo, sorteio) {
  const s = new Set(sorteio.trevos || []);
  return (jogo.trevos || []).filter((t) => s.has(t)).length;
}
