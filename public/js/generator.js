// Gerador de jogos, fechamentos (desdobramentos) e backtest.
import { comb, MESES } from './config.js';
import { ehPrimo, maiorSequencia, linhasOcupadas, conjuntos } from './stats.js';
import { conferirJogo } from './conferir.js';

export const ESTRATEGIAS = {
  inteligente: { nome: 'Inteligente (ensemble)', desc: 'Combina frequência histórica, tendência recente e atraso, e aplica todos os filtros de equilíbrio.' },
  equilibrado: { nome: 'Equilibrado', desc: 'Sorteio uniforme, mas só aceita jogos com perfil típico (pares, soma, primos, sequências, linhas).' },
  quentes: { nome: 'Dezenas quentes', desc: 'Dá mais peso às dezenas que mais saíram nos últimos 30 concursos.' },
  frias: { nome: 'Dezenas atrasadas', desc: 'Dá mais peso às dezenas que estão há mais tempo sem sair.' },
  misto: { nome: 'Misto quente + atrasado', desc: 'Metade do jogo vem das quentes, metade das atrasadas.' },
  antipopular: { nome: 'Anti-popular', desc: 'Evita padrões que muita gente joga (datas, sequências, múltiplos de 5). Não aumenta a chance de ganhar, mas reduz a chance de dividir o prêmio.' },
  aleatorio: { nome: 'Surpresinha pura', desc: 'Aleatório uniforme, sem qualquer filtro — exatamente como a Surpresinha da Caixa.' },
};

// ------------------------------------------------------------------ RNG
// crypto.getRandomValues: aleatoriedade criptográfica, sem viés de Math.random
function rand() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

function sortearPonderado(itens, pesos, k, jaUsados = new Set()) {
  const pool = itens.map((v, i) => ({ v, w: Math.max(pesos[i], 1e-9) })).filter((x) => !jaUsados.has(x.v));
  const out = [];
  while (out.length < k && pool.length) {
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = rand() * total, i = 0;
    for (; i < pool.length - 1; i++) { r -= pool[i].w; if (r <= 0) break; }
    out.push(pool[i].v);
    pool.splice(i, 1);
  }
  return out;
}

const normalizar = (obj, univ) => {
  const vals = univ.map((n) => obj[n] ?? 0);
  const mn = Math.min(...vals), mx = Math.max(...vals);
  const o = {};
  univ.forEach((n, i) => { o[n] = mx === mn ? 0.5 : (vals[i] - mn) / (mx - mn); });
  return o;
};

function pesosPorEstrategia(estrategia, a) {
  const u = a.universo;
  const fN = normalizar(a.freq, u), qN = normalizar(a.quente30, u), atN = normalizar(a.atraso, u);
  return u.map((n) => {
    switch (estrategia) {
      case 'quentes': return 0.2 + qN[n] ** 1.5;
      case 'frias': return 0.2 + atN[n] ** 1.5;
      case 'inteligente': return 1 + 0.35 * fN[n] + 0.4 * qN[n] + 0.25 * atN[n];
      case 'antipopular': return n > 31 ? 1.6 : 1; // datas (1–31) são as mais jogadas
      default: return 1;
    }
  });
}

// ------------------------------------------------------------ popularidade
/** 0 = pouco provável de ser jogado por outros · 100 = padrão muito popular */
export function popularidade(cfg, dezenas, ultimo) {
  const d = [...dezenas].sort((a, b) => a - b);
  let p = 0;
  if (cfg.max > 31) p += 50 * (d.filter((n) => n <= 31).length / d.length - 31 / cfg.max) / (1 - 31 / cfg.max);
  const difs = d.slice(1).map((x, i) => x - d[i]);
  if (difs.length && difs.every((x) => x === difs[0])) p += 40; // progressão aritmética
  if (d.length > cfg.sorteadas || cfg.max <= 31) {
    // volantes pequenos (Lotofácil, Dia de Sorte): sequências e finais repetidos são naturais
    p += 8 * Math.max(0, maiorSequencia(d) - Math.ceil(d.length / 2));
    return Math.max(0, Math.min(100, Math.round(p)));
  }
  p += 6 * Math.max(0, maiorSequencia(d) - 2);
  p += 4 * Math.max(0, d.filter((n) => n % 5 === 0).length - Math.round(d.length / 5));
  const finais = new Map();
  d.forEach((n) => finais.set(n % 10, (finais.get(n % 10) || 0) + 1));
  p += 5 * Math.max(0, Math.max(...finais.values()) - 2);
  if (ultimo?.dezenas && cfg.sorteadas <= 7) {
    const s = new Set(ultimo.dezenas);
    const rep = d.filter((n) => s.has(n)).length;
    if (rep >= cfg.sorteadas - 1) p += 30;
  }
  if (linhasOcupadas(cfg, d) <= 2 && cfg.max > 25) p += 20;
  return Math.max(0, Math.min(100, Math.round(p)));
}

// ------------------------------------------------------------------ filtros
export function avaliarFiltros(cfg, a, dezenas) {
  const f = a.faixas;
  const n = dezenas.length;
  const aplicavel = n === cfg.sorteadas && cfg.id !== 'lotomania';
  if (!aplicavel) return { aplicavel: false, resultados: [] };
  const dentro = (v, [lo, hi]) => v >= lo && v <= hi;
  const soma = dezenas.reduce((s, x) => s + x, 0);
  const nPares = dezenas.filter((x) => x % 2 === 0).length;
  const nPrimos = dezenas.filter(ehPrimo).length;
  const seq = maiorSequencia(dezenas);
  const lin = linhasOcupadas(cfg, dezenas);
  const r = [
    { id: 'pares', nome: 'Pares/ímpares', valor: `${nPares}/${n - nPares}`, ok: dentro(nPares, f.pares), alvo: `${f.pares[0]}–${f.pares[1]} pares` },
    { id: 'soma', nome: 'Soma', valor: soma, ok: dentro(soma, f.soma), alvo: `${f.soma[0]}–${f.soma[1]}` },
    { id: 'primos', nome: 'Primos', valor: nPrimos, ok: dentro(nPrimos, f.primos), alvo: `${f.primos[0]}–${f.primos[1]}` },
    { id: 'seq', nome: 'Sequência máx.', valor: seq, ok: seq <= f.seq[1], alvo: `≤ ${f.seq[1]}` },
    { id: 'linhas', nome: 'Linhas ocupadas', valor: lin, ok: dentro(lin, f.linhas), alvo: `${f.linhas[0]}–${f.linhas[1]}` },
  ];
  if (f.repetidas && a.ultimo) {
    const s = new Set(a.ultimo.dezenas);
    const rep = dezenas.filter((x) => s.has(x)).length;
    r.push({ id: 'repetidas', nome: 'Repetidas do último', valor: rep, ok: dentro(rep, f.repetidas), alvo: `${f.repetidas[0]}–${f.repetidas[1]}` });
  }
  const chave = [...dezenas].sort((x, y) => x - y).join(',');
  r.push({ id: 'inedito', nome: 'Inédito na história', valor: a.jaSorteados.has(chave) ? 'já saiu' : 'sim', ok: !a.jaSorteados.has(chave), alvo: 'nunca sorteado' });
  return { aplicavel: true, resultados: r };
}

// ------------------------------------------------------------------ gerador
/**
 * opts: { qtd, dezenas, estrategia, fixas[], excluidas[], filtros:Set(ids), maxComum, trevos, porColuna }
 */
export function gerarJogos(cfg, a, opts) {
  if (cfg.colunasSS) return gerarSuperSete(cfg, a, opts);
  const { qtd = 1, estrategia = 'inteligente' } = opts;
  const k = Math.min(Math.max(opts.dezenas || cfg.apostaMin, cfg.apostaMin), cfg.apostaMax);
  const fixas = [...new Set(opts.fixas || [])].filter((n) => n >= cfg.min && n <= cfg.max).slice(0, k);
  const excl = new Set((opts.excluidas || []).filter((n) => !fixas.includes(n)));
  const usarFiltros = estrategia === 'aleatorio' ? new Set() :
    (['inteligente', 'equilibrado'].includes(estrategia) ? new Set(['pares', 'soma', 'primos', 'seq', 'linhas', 'repetidas', 'inedito']) : (opts.filtros || new Set(['inedito'])));
  const maxComum = opts.maxComum ?? cfg.sorteadas;

  const univ = a.universo.filter((n) => !excl.has(n));
  const pesosBase = pesosPorEstrategia(estrategia, a);
  const pesos = univ.map((n) => pesosBase[a.universo.indexOf(n)]);
  const jogos = [];
  let tentativasTotais = 0;

  for (let g = 0; g < qtd; g++) {
    let melhor = null, melhorScore = -Infinity;
    for (let t = 0; t < 4000; t++) {
      tentativasTotais++;
      let dez;
      if (estrategia === 'misto') {
        const resto = k - fixas.length;
        const metade = Math.ceil(resto / 2);
        const qN = univ.map((n) => 0.1 + (a.quente30[n] || 0));
        const atN = univ.map((n) => 0.1 + (a.atraso[n] || 0));
        const usados = new Set(fixas);
        const q = sortearPonderado(univ, qN, metade, usados);
        q.forEach((x) => usados.add(x));
        dez = [...fixas, ...q, ...sortearPonderado(univ, atN, resto - metade, usados)];
      } else {
        dez = [...fixas, ...sortearPonderado(univ, pesos, k - fixas.length, new Set(fixas))];
      }
      if (dez.length < k) break;
      dez.sort((x, y) => x - y);

      const av = avaliarFiltros(cfg, a, dez);
      const falhas = av.resultados.filter((r) => usarFiltros.has(r.id) && !r.ok).length;
      const pop = popularidade(cfg, dez, a.ultimo);
      const comum = jogos.reduce((m, j) => Math.max(m, j.dezenas.filter((x) => dez.includes(x)).length), 0);
      const repetido = jogos.some((j) => j.dezenas.join() === dez.join());
      let score = -falhas * 100 - (comum > maxComum ? 50 * (comum - maxComum) : 0) - (repetido ? 1000 : 0);
      const limitePop = estrategia === 'antipopular' ? 15 : estrategia === 'inteligente' ? 25 : 101;
      if (estrategia === 'antipopular' || estrategia === 'inteligente') score -= pop;
      if (score > melhorScore) { melhorScore = score; melhor = dez; }
      if (falhas === 0 && comum <= maxComum && !repetido && pop <= limitePop) break;
    }
    if (!melhor) break;
    jogos.push(montarJogo(cfg, a, melhor, estrategia, opts));
  }
  return { jogos, tentativas: tentativasTotais };
}

function montarJogo(cfg, a, dezenas, estrategia, opts) {
  const jogo = { dezenas };
  if (cfg.trevos) {
    const t = Math.min(Math.max(opts.trevos || 2, cfg.trevos.apostaMin), cfg.trevos.apostaMax);
    const univ = Object.keys(a.trevos.freq).map(Number);
    const pesos = univ.map((x) => estrategia === 'quentes' ? 1 + a.trevos.freq[x] : estrategia === 'frias' ? 1 + a.trevos.atraso[x] : 1);
    jogo.trevos = sortearPonderado(univ, pesos, t).sort((x, y) => x - y);
  }
  if (cfg.extra) {
    const lista = cfg.extra === 'mes' ? MESES.map((m) => a.extras.find((e) => e.nome.toLowerCase() === m.toLowerCase()) || { nome: m, vezes: 0, atraso: a.concursos })
      : a.extras;
    if (lista.length) {
      const pesos = lista.map((e) => estrategia === 'quentes' || estrategia === 'inteligente' ? 1 + e.vezes : estrategia === 'frias' ? 1 + e.atraso : 1);
      jogo.extra = sortearPonderado(lista.map((e) => e.nome), pesos, 1)[0];
    }
  }
  jogo.filtros = avaliarFiltros(cfg, a, dezenas);
  jogo.popularidade = popularidade(cfg, dezenas, a.ultimo);
  jogo.estrategia = estrategia;
  return jogo;
}

function gerarSuperSete(cfg, a, opts) {
  const { qtd = 1, estrategia = 'inteligente' } = opts;
  const porColuna = Math.min(Math.max(opts.porColuna || 1, 1), 3);
  const jogos = [];
  for (let g = 0; g < qtd; g++) {
    let colunas;
    for (let t = 0; t < 200; t++) {
      colunas = a.colunas.map((c) => {
        const dig = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        const fmax = Math.max(...Object.values(c.freq)) || 1;
        const amax = Math.max(...Object.values(c.atraso)) || 1;
        const pesos = dig.map((d) => {
          if (estrategia === 'quentes') return 0.2 + c.freq[d] / fmax;
          if (estrategia === 'frias') return 0.2 + c.atraso[d] / amax;
          if (estrategia === 'inteligente') return 1 + 0.5 * c.freq[d] / fmax + 0.5 * c.atraso[d] / amax;
          return 1;
        });
        return sortearPonderado(dig, pesos, porColuna).sort((x, y) => x - y);
      });
      const chave = colunas.map((c) => c.join('')).join('|');
      if (!jogos.some((j) => j.colunas.map((c) => c.join('')).join('|') === chave)) break;
    }
    jogos.push({ colunas, dezenas: colunas.flat(), estrategia, filtros: { aplicavel: false, resultados: [] }, popularidade: 0 });
  }
  return { jogos, tentativas: qtd };
}

// --------------------------------------------------------------- fechamento
/**
 * Desdobramento com garantia: cobre todos os subconjuntos de tamanho `garantia` do grupo
 * com jogos de `k` dezenas. Se `garantia` sorteadas estiverem no grupo, ao menos um jogo
 * terá pelo menos `garantia` acertos. Algoritmo guloso construtivo.
 */
export function fechamento(grupo, k, garantia, limiteJogos = 500) {
  grupo = [...new Set(grupo)].sort((a, b) => a - b);
  const n = grupo.length;
  if (k > n) throw new Error('O grupo precisa ter mais dezenas que o tamanho do jogo.');
  if (garantia > k) throw new Error('A garantia não pode ser maior que o tamanho do jogo.');
  if (comb(n, garantia) > 200000) throw new Error('Combinação grande demais — reduza o grupo ou a garantia.');

  // enumera t-subconjuntos como bitmask dos índices do grupo
  const alvos = new Set();
  const gerarSub = (ini, t, mask) => {
    if (t === 0) { alvos.add(mask); return; }
    for (let i = ini; i <= n - t; i++) gerarSub(i + 1, t - 1, mask | (1 << i));
  };
  gerarSub(0, garantia, 0);

  const subsDe = (idxs, t) => {
    const out = [];
    const rec = (ini, t2, mask) => {
      if (t2 === 0) { out.push(mask); return; }
      for (let i = ini; i <= idxs.length - t2; i++) rec(i + 1, t2 - 1, mask | (1 << idxs[i]));
    };
    rec(0, t, 0);
    return out;
  };
  const ganho = (ticket, e) => {
    // novos alvos cobertos ao adicionar e ao ticket
    if (ticket.length < garantia - 1) return 0;
    return subsDe(ticket, garantia - 1).reduce((s, m) => s + (alvos.has(m | (1 << e)) ? 1 : 0), 0);
  };

  const jogos = [];
  const total = alvos.size;
  while (alvos.size && jogos.length < limiteJogos) {
    const semente = alvos.values().next().value;
    const ticket = [];
    for (let i = 0; i < n; i++) if (semente & (1 << i)) ticket.push(i);
    while (ticket.length < k) {
      let best = -1, bestG = -1;
      const ordem = [...Array(n).keys()].filter((i) => !ticket.includes(i)).sort(() => rand() - 0.5);
      for (const e of ordem) {
        const g = ganho(ticket, e);
        if (g > bestG) { bestG = g; best = e; }
      }
      ticket.push(best);
    }
    ticket.sort((x, y) => x - y);
    subsDe(ticket, garantia).forEach((m) => alvos.delete(m));
    jogos.push(ticket.map((i) => grupo[i]));
  }
  return { jogos, cobertura: 1 - alvos.size / total, completo: alvos.size === 0 };
}

// ------------------------------------------------------------------ backtest
/** Mediana do prêmio pago, nos últimos 300 concursos, na faixa cuja descrição casa com `re`. */
function valorMediano(sorteios, re) {
  const vals = [];
  for (const s of sorteios.slice(-300)) {
    for (const p of s.premiacoes || []) {
      if (re.test(p.descricao || '') && p.ganhadores > 0 && p.valor > 0) vals.push(p.valor);
    }
  }
  if (!vals.length) return 0;
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)];
}

/** Simula os jogos contra todo o histórico: quantas vezes cada faixa teria sido atingida. */
export function backtest(cfg, jogos, sorteios) {
  const faixas = new Map(); // chave -> { rotulo, ordem, vezes, mediana, acertos }
  const faixa = (chave, rotulo, ordem, re, acertosN = null) => {
    if (!faixas.has(chave)) faixas.set(chave, { rotulo, ordem, vezes: 0, mediana: valorMediano(sorteios, re), acertos: acertosN });
    return faixas.get(chave);
  };
  // +Milionária: a faixa depende também dos trevos
  const faixaTrevos = (h, dois) => faixa(`${h}+${dois ? 2 : 1}`, `${h} acertos + ${dois ? '2 trevos' : h >= 4 ? '1 ou nenhum trevo' : '1 trevo'}`,
    h * 10 + (dois ? 2 : 1), new RegExp(`^${h} acertos? \\+ ${dois ? 2 : 1}`, 'i'), h);
  if (cfg.trevos) {
    for (const h of [6, 5, 4, 3, 2]) { faixaTrevos(h, true); faixaTrevos(h, false); }
  } else {
    cfg.faixas.forEach((f) => faixa(f, `${f} acertos`, f, new RegExp(`^${f} acerto`, 'i'), f));
  }

  let premiosEstimados = 0;
  const melhores = [];
  for (const s of sorteios) {
    for (const [ji, j] of jogos.entries()) {
      const r = conferirJogo(cfg, j, s);
      for (const { acertos: h, premiado } of r.sorteios) {
        if (!premiado) continue;
        const f = cfg.trevos ? faixaTrevos(h, r.trevos === 2) : faixas.get(h);
        f.vezes++;
        premiosEstimados += f.mediana;
        const destaque = cfg.trevos ? h >= 4 : h === cfg.faixas[0] || h === cfg.faixas[1];
        if (destaque) melhores.push({ concurso: s.concurso, jogo: ji + 1, acertos: cfg.trevos ? `${h}+${r.trevos}🍀` : h, data: s.data });
      }
      if (r.extra) {
        const nome = cfg.extra === 'time' ? 'Time do Coração' : 'Mês da Sorte';
        const f = faixa('extra', nome, -1, new RegExp(`^${nome}`, 'i'));
        f.vezes++;
        premiosEstimados += f.mediana;
      }
    }
  }
  const custoPorConcurso = jogos.reduce((s, j) => s + (j.custo || cfg.precoBase), 0);
  return {
    linhas: [...faixas.values()].sort((a, b) => b.ordem - a.ordem),
    concursos: sorteios.length, custoTotal: custoPorConcurso * sorteios.length,
    premiosEstimados, melhores: melhores.slice(-30).reverse(),
  };
}

/** Simulação Monte Carlo: jogos aleatórios no mesmo período — referência para comparar. */
export function baselineAleatorio(cfg, a, sorteios, qtdJogos, k) {
  const conj = conjuntos(cfg, sorteios);
  const hist = {};
  cfg.faixas.forEach((f) => { hist[f] = 0; });
  const runs = 20;
  for (let r = 0; r < runs; r++) {
    for (let j = 0; j < qtdJogos; j++) {
      const jogo = new Set(sortearPonderado(a.universo, a.universo.map(() => 1), k));
      for (const c of conj) {
        const h = c.dezenas.filter((x) => jogo.has(x)).length;
        if (hist[h] !== undefined) hist[h]++;
      }
    }
  }
  Object.keys(hist).forEach((f) => { hist[f] /= runs; });
  return hist;
}
