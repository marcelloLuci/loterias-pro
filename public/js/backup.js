// Backup de "Meus jogos": os jogos ficam só no navegador e somem se os dados forem limpos.
import { LOTERIAS } from './config.js';

/** `ler(lot)` devolve os jogos salvos daquela loteria. */
export function montarBackup(ler) {
  const jogos = {};
  for (const lot of Object.keys(LOTERIAS)) {
    const lista = ler(lot);
    if (lista?.length) jogos[lot] = lista;
  }
  return { app: 'loterias-pro', versao: 1, criado: Date.now(), jogos };
}

const inteiros = (a, min, max) => Array.isArray(a) && a.every((n) => Number.isInteger(n) && n >= min && n <= max);

/** Copia só campos conhecidos e válidos: o arquivo pode ter sido editado à mão. */
function limparJogo(cfg, j) {
  if (!j || typeof j !== 'object') return null;
  const jogo = {};
  if (cfg.colunasSS) {
    if (!Array.isArray(j.colunas) || j.colunas.length !== 7) return null;
    if (!j.colunas.every((c) => inteiros(c, 0, 9) && c.length >= 1 && c.length <= 3)) return null;
    jogo.colunas = j.colunas;
    jogo.dezenas = j.colunas.flat();
  } else {
    if (!inteiros(j.dezenas, cfg.min, cfg.max) || new Set(j.dezenas).size !== j.dezenas.length) return null;
    if (j.dezenas.length < cfg.sorteadas || j.dezenas.length > cfg.apostaMax) return null;
    jogo.dezenas = j.dezenas;
  }
  if (cfg.trevos && inteiros(j.trevos, cfg.trevos.min, cfg.trevos.max)) jogo.trevos = j.trevos;
  if (cfg.extra && typeof j.extra === 'string') jogo.extra = j.extra.slice(0, 60);
  jogo.concurso = Number.isInteger(j.concurso) && j.concurso > 0 ? j.concurso : null;
  if (Number.isFinite(j.criado)) jogo.criado = j.criado;
  if (Number.isFinite(j.custo) && j.custo >= 0) jogo.custo = j.custo;
  return jogo;
}

/** Lê o arquivo de backup; lança erro se não for um. */
export function lerBackup(texto) {
  let b;
  try { b = JSON.parse(String(texto).replace(/^\uFEFF/, '')); } catch { b = null; }
  if (b?.app !== 'loterias-pro' || !b.jogos) throw new Error('Este arquivo não é um backup do Loterias PRO.');
  const jogos = {};
  for (const [lot, cfg] of Object.entries(LOTERIAS)) {
    const lista = (Array.isArray(b.jogos[lot]) ? b.jogos[lot] : []).map((j) => limparJogo(cfg, j)).filter(Boolean);
    if (lista.length) jogos[lot] = lista;
  }
  return jogos;
}

/** Acrescenta aos jogos atuais só o que ainda não está salvo. */
export function juntar(atuais, novos) {
  const chave = (j) => JSON.stringify([j.concurso || null, j.colunas || j.dezenas, j.trevos || null, j.extra || null]);
  const tenho = new Map();
  atuais.forEach((j) => tenho.set(chave(j), (tenho.get(chave(j)) || 0) + 1));
  const faltam = novos.filter((j) => {
    const n = tenho.get(chave(j)) || 0;
    if (n) tenho.set(chave(j), n - 1);
    return !n;
  });
  return { lista: [...atuais, ...faltam], adicionados: faltam.length };
}
