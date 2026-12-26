// Otimizador de cobertura.
//
// A chance de UM jogo acertar é fixa. Mas a chance de um CONJUNTO de jogos ganhar
// pelo menos um prêmio depende de como os jogos se sobrepõem: jogos parecidos
// acertam e erram juntos. Este módulo simula milhares de sorteios aleatórios e troca
// dezenas entre os jogos até maximizar a fração de sorteios em que pelo menos um
// jogo é premiado. O ganho é medido depois em sorteios novos (não usados na otimização).

function rngInt(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
}

function popcount(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Menor número de acertos premiado (Lotomania também premia 0; +Milionária depende dos trevos). */
function limiar(cfg) {
  return Math.min(...cfg.faixas.filter((f) => f > 0));
}

// Cada concurso simulado tem `R` sorteios (2 na Dupla Sena) e, na +Milionária, um par de trevos.
function sortearMascaras(cfg, M) {
  const W = Math.ceil((cfg.max - cfg.min + 1) / 32);
  const R = cfg.duplo ? 2 : 1;
  const masks = new Uint32Array(M * R * W);
  const trevos = cfg.trevos ? new Uint32Array(M) : null;
  const U = cfg.max - cfg.min + 1;
  const idx = new Uint8Array(U);
  for (let m = 0; m < M * R; m++) {
    for (let i = 0; i < U; i++) idx[i] = i;
    for (let i = 0; i < cfg.sorteadas; i++) {
      const j = i + rngInt(U - i);
      const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
      masks[m * W + (idx[i] >>> 5)] |= 1 << (idx[i] & 31);
    }
  }
  if (trevos) {
    const nt = cfg.trevos.max - cfg.trevos.min + 1;
    for (let m = 0; m < M; m++) {
      const a = rngInt(nt);
      const b = (a + 1 + rngInt(nt - 1)) % nt;
      trevos[m] = (1 << a) | (1 << b);
    }
  }
  return { masks, trevos, W, R, M };
}

function mascaraJogo(cfg, dezenas, W) {
  const m = new Uint32Array(W);
  for (const n of dezenas) { const i = n - cfg.min; m[i >>> 5] |= 1 << (i & 31); }
  return m;
}

const mascaraTrevos = (cfg, jogo) => (jogo.trevos || []).reduce((m, t) => m | (1 << (t - cfg.trevos.min)), 0);

/** Marca em `alvo` os concursos simulados em que o jogo é premiado. */
function marcarPremiados(cfg, mask, trevosJogo, amostra, alvo) {
  const { masks, trevos, W, R, M } = amostra;
  const t = limiar(cfg);
  const zeroPremia = cfg.faixas.includes(0);
  for (let m = 0; m < M; m++) {
    let premiado = 0;
    for (let r = 0; r < R && !premiado; r++) {
      let h = 0;
      for (let w = 0; w < W; w++) h += popcount(mask[w] & masks[(m * R + r) * W + w]);
      if (trevos) premiado = h >= 4 || (h >= 2 && popcount(trevosJogo & trevos[m]) >= 1) ? 1 : 0;
      else premiado = h >= t || (zeroPremia && h === 0) ? 1 : 0;
    }
    alvo[m] = premiado;
  }
}

/** Fração dos concursos simulados em que pelo menos um dos jogos é premiado. */
export function chanceConjunto(cfg, jogos, amostra) {
  const { W, M } = amostra;
  const algum = new Uint8Array(M);
  const um = new Uint8Array(M);
  for (const j of jogos) {
    marcarPremiados(cfg, mascaraJogo(cfg, j.dezenas, W), cfg.trevos ? mascaraTrevos(cfg, j) : 0, amostra, um);
    for (let m = 0; m < M; m++) algum[m] |= um[m];
  }
  let ok = 0;
  for (let m = 0; m < M; m++) ok += algum[m];
  return ok / M;
}

/**
 * Otimiza os jogos (mesma quantidade e tamanho) para maximizar a chance de algum prêmio.
 * opts: { fixas: [], excluidas: [], tempoMs, aceitar(jogoDezenas) -> bool }
 */
export function otimizarCobertura(cfg, jogos, opts = {}) {
  if (cfg.colunasSS || jogos.length < 2) return { jogos, antes: null, depois: null, aplicado: false };
  const tempo = opts.tempoMs ?? 1200;
  const fixas = new Set(opts.fixas || []);
  const excl = new Set(opts.excluidas || []);
  const universo = [];
  for (let n = cfg.min; n <= cfg.max; n++) if (!excl.has(n)) universo.push(n);

  const treino = sortearMascaras(cfg, 6000);
  const { W, M } = treino;
  const G = jogos.length;
  const dez = jogos.map((j) => [...j.dezenas]);
  const tv = jogos.map((j) => (cfg.trevos ? mascaraTrevos(cfg, j) : 0)); // trevos não são trocados
  const premiado = jogos.map(() => new Uint8Array(M)); // premiado[g][m]
  const cobertos = new Uint16Array(M);                  // quantos jogos premiados em cada concurso

  for (let g = 0; g < G; g++) {
    marcarPremiados(cfg, mascaraJogo(cfg, dez[g], W), tv[g], treino, premiado[g]);
    for (let m = 0; m < M; m++) cobertos[m] += premiado[g][m];
  }

  const novo = new Uint8Array(M);
  const inicio = performance.now();
  let iter = 0, aceitas = 0;
  while (performance.now() - inicio < tempo && iter < 20000) {
    iter++;
    const g = rngInt(G);
    const trocaveis = dez[g].filter((n) => !fixas.has(n));
    if (!trocaveis.length) continue;
    const sai = trocaveis[rngInt(trocaveis.length)];
    const fora = universo.filter((n) => !dez[g].includes(n));
    if (!fora.length) continue;
    const entra = fora[rngInt(fora.length)];
    const cand = dez[g].map((n) => (n === sai ? entra : n)).sort((a, b) => a - b);
    if (dez.some((d, i) => i !== g && d.join() === cand.join())) continue;
    if (opts.aceitar && !opts.aceitar(cand)) continue;
    marcarPremiados(cfg, mascaraJogo(cfg, cand, W), tv[g], treino, novo);
    let delta = 0;
    for (let m = 0; m < M; m++) {
      if (novo[m] === premiado[g][m]) continue;
      const c = cobertos[m] - premiado[g][m] + novo[m];
      if (cobertos[m] === 0 && c > 0) delta++;
      else if (cobertos[m] > 0 && c === 0) delta--;
    }
    if (delta >= 0) {
      for (let m = 0; m < M; m++) cobertos[m] = cobertos[m] - premiado[g][m] + novo[m];
      premiado[g].set(novo);
      dez[g] = cand;
      if (delta > 0) aceitas++;
    }
  }

  // validação honesta: concursos novos, nunca vistos pela otimização
  const teste = sortearMascaras(cfg, 20000);
  const antes = chanceConjunto(cfg, jogos, teste);
  const depois = chanceConjunto(cfg, jogos.map((j, i) => ({ ...j, dezenas: dez[i] })), teste);
  if (depois < antes) return { jogos, antes, depois: antes, aplicado: false, iter };
  return { jogos: dez, antes, depois, aplicado: true, iter, melhorias: aceitas };
}

/** Referência: chance de N jogos sorteados ao acaso de forma independente. */
export function chanceAleatoria(pUm, n) { return 1 - (1 - pUm) ** n; }
