// Planejamento por orçamento: escolhe o formato de aposta que melhor aproveita o dinheiro.
import { comb, custoAposta } from './config.js';

const hiper = (N, k, n, h) => (comb(n, h) * comb(N - n, k - h)) / comb(N, k);

/** Probabilidades de UMA aposta com n dezenas: prêmio máximo e qualquer prêmio. */
export function probAposta(cfg, n) {
  if (cfg.colunasSS) {
    // Super Sete simples: 1 número por coluna, chance 1/10 por coluna; prêmio a partir de 3 colunas
    let algum = 0;
    for (let h = 3; h <= 7; h++) algum += comb(7, h) * 0.1 ** h * 0.9 ** (7 - h);
    return { max: 1e-7, algum };
  }
  const N = cfg.max - cfg.min + 1, k = cfg.sorteadas;
  if (cfg.trevos) {
    // apostas com 2 trevos: P(acertar os 2) = 1/15 · P(acertar ao menos 1) = 9/15
    const p = (h) => hiper(N, k, n, h);
    const max = p(6) / 15;
    const algum = p(6) + p(5) + p(4) + (p(3) + p(2)) * (9 / 15);
    return { max, algum };
  }
  let max = hiper(N, k, n, k);
  let algum = cfg.faixas.reduce((s, h) => s + hiper(N, k, n, h), 0);
  if (cfg.duplo) { max = 1 - (1 - max) ** 2; algum = 1 - (1 - algum) ** 2; }
  return { max, algum };
}

/**
 * Lista os planos possíveis para um orçamento numa modalidade.
 * Plano = g apostas de n dezenas + s apostas simples com o troco.
 */
export function planos(cfg, orcamento, objetivo = 'algum') {
  const minN = cfg.apostaMin;
  const precoMin = custoAposta(cfg, cfg.colunasSS ? 1 : minN);
  const pMin = probAposta(cfg, minN);
  const out = [];
  const maxN = cfg.colunasSS ? minN : cfg.apostaMax;
  for (let n = minN; n <= maxN; n++) {
    const c = custoAposta(cfg, cfg.colunasSS ? 1 : n);
    if (c > orcamento + 1e-9) break;
    const g = Math.floor((orcamento + 1e-9) / c);
    const resto = orcamento - g * c;
    const s = n > minN ? Math.floor((resto + 1e-9) / precoMin) : 0;
    const p = probAposta(cfg, n);
    const custo = g * c + s * precoMin;
    out.push({
      n, g, s, custo, troco: orcamento - custo, precoUnit: c,
      pMax: Math.min(1, g * p.max + s * pMin.max),
      pAlgum: 1 - (1 - p.algum) ** g * (1 - pMin.algum) ** s,
      descricao: `${g} aposta${g > 1 ? 's' : ''} de ${cfg.colunasSS ? '7 colunas' : `${n} dezenas`}${s ? ` + ${s} simples` : ''}`,
    });
  }
  const chave = objetivo === 'max' ? 'pMax' : 'pAlgum';
  // desempate: mais dinheiro aproveitado, depois mais apostas (mais diversidade)
  out.sort((a, b) => {
    const d = (b[chave] - a[chave]) / Math.max(a[chave], b[chave], 1e-300);
    if (Math.abs(d) > 1e-6) return d > 0 ? 1 : -1;
    return b.custo - a.custo || (b.g + b.s) - (a.g + a.s);
  });
  return out;
}

/** Divide o orçamento total igualmente entre as modalidades (múltiplos de R$ 0,50). */
export function dividirIgual(total, lots) {
  if (!lots.length) return {};
  const base = Math.floor((total / lots.length) * 2) / 2;
  const o = {};
  lots.forEach((l) => { o[l] = base; });
  o[lots[0]] = Math.round((total - base * (lots.length - 1)) * 100) / 100;
  return o;
}
