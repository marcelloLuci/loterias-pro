// Leitura de jogos digitados e regras de premiação (sem DOM, para poder testar).
import { acertos, acertosTrevos, chaveExtra } from './stats.js';

/**
 * Converte texto livre (um jogo por linha) em jogos.
 * Linhas que não formam um jogo válido são devolvidas em `ignoradas`.
 */
export function parseJogos(cfg, txt) {
  const jogos = [], ignoradas = [];
  for (const linha of String(txt).split(/\n+/).map((l) => l.trim()).filter(Boolean)) {
    const jogo = cfg.colunasSS ? lerSuperSete(linha) : lerDezenas(cfg, linha);
    if (jogo) jogos.push(jogo); else ignoradas.push(linha);
  }
  return { jogos, ignoradas };
}

function lerSuperSete(linha) {
  const cols = linha.split('|').map((c) => c.split(/[^\d]+/).filter(Boolean).map(Number));
  if (cols.length === 7 && cols.every((c) => c.length >= 1 && c.length <= 3 && c.every((d) => d <= 9))) {
    return { colunas: cols, dezenas: cols.flat() };
  }
  const dig = linha.replace(/\D/g, '').split('').map(Number);
  return cols.length === 1 && dig.length === 7 ? { colunas: dig.map((d) => [d]), dezenas: dig } : null;
}

function lerDezenas(cfg, linha) {
  // separa uma única vez: "dezenas" | tudo o que vem depois do primeiro "+" ou "trevos"
  const [, principal, resto = ''] = linha.match(/^(.*?)(?:(?:\+|trevos?)(.*))?$/i);
  let d = (principal.match(/\d+/g) || []).map(Number);
  if (cfg.id === 'lotomania') d = d.map((n) => (n === 100 ? 0 : n));
  d = [...new Set(d)].filter((n) => n >= cfg.min && n <= cfg.max).sort((x, y) => x - y);
  if (d.length < cfg.sorteadas || d.length > cfg.apostaMax) return null;
  const jogo = { dezenas: d };
  if (cfg.trevos) {
    const t = [...new Set((resto.match(/\d+/g) || []).map(Number))]
      .filter((n) => n >= cfg.trevos.min && n <= cfg.trevos.max).sort((x, y) => x - y);
    if (t.length > cfg.trevos.apostaMax) return null;
    jogo.trevos = t;
  }
  if (cfg.extra && resto.trim()) jogo.extra = resto.trim();
  return jogo;
}

/** A aposta é premiada com `h` acertos (e `t` trevos, na +Milionária)? */
export function premiaDezenas(cfg, h, t = 0) {
  if (cfg.trevos) return h >= 4 || (h >= 2 && t >= 1);
  return cfg.faixas.includes(h);
}

/**
 * Confere um jogo contra um concurso.
 * sorteios: um item por sorteio (a Dupla Sena tem dois) com os acertos e se premiou.
 * extra: true/false para Time do Coração / Mês da Sorte; null se o jogo não tem.
 */
export function conferirJogo(cfg, jogo, sorteio) {
  const trevos = cfg.trevos ? acertosTrevos(jogo, sorteio) : null;
  const rodadas = cfg.duplo && sorteio.dezenas2?.length ? [false, true] : [false];
  const sorteios = rodadas.map((segundo) => {
    const h = acertos(cfg, jogo, sorteio, segundo);
    return { acertos: h, premiado: premiaDezenas(cfg, h, trevos ?? 0) };
  });
  const sorteado = cfg.extra ? sorteio[cfg.extra === 'time' ? 'time' : 'mes'] : null;
  const extra = cfg.extra && jogo.extra && sorteado ? chaveExtra(jogo.extra) === chaveExtra(sorteado) : null;
  return { sorteios, trevos, extra, premiado: extra === true || sorteios.some((s) => s.premiado) };
}
