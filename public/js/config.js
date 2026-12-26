// Configuração compartilhada (servidor + navegador) de todas as modalidades.
// Preços base: confira sempre no site da Caixa — podem ser reajustados.

export const LOTERIAS = {
  megasena: {
    id: 'megasena', nome: 'Mega-Sena', cor: '#209869',
    min: 1, max: 60, sorteadas: 6, apostaMin: 6, apostaMax: 20, precoBase: 6.0,
    faixas: [6, 5, 4], colunas: 10, dias: 'Ter · Qui · Dom',
  },
  lotofacil: {
    id: 'lotofacil', nome: 'Lotofácil', cor: '#930089',
    min: 1, max: 25, sorteadas: 15, apostaMin: 15, apostaMax: 20, precoBase: 3.5,
    faixas: [15, 14, 13, 12, 11], colunas: 5, dias: 'Seg a Sex · Dom',
  },
  quina: {
    id: 'quina', nome: 'Quina', cor: '#260085',
    min: 1, max: 80, sorteadas: 5, apostaMin: 5, apostaMax: 15, precoBase: 3.0,
    faixas: [5, 4, 3, 2], colunas: 10, dias: 'Seg a Sex · Dom',
  },
  lotomania: {
    id: 'lotomania', nome: 'Lotomania', cor: '#f78100',
    min: 0, max: 99, sorteadas: 20, apostaMin: 50, apostaMax: 50, precoBase: 3.0, precoFixo: true,
    faixas: [20, 19, 18, 17, 16, 15, 0], colunas: 10, dias: 'Seg · Qua · Sex',
  },
  duplasena: {
    id: 'duplasena', nome: 'Dupla Sena', cor: '#a61324',
    min: 1, max: 50, sorteadas: 6, apostaMin: 6, apostaMax: 15, precoBase: 3.0, duplo: true,
    faixas: [6, 5, 4, 3], colunas: 10, dias: 'Seg · Qua · Sex',
  },
  timemania: {
    id: 'timemania', nome: 'Timemania', cor: '#00a33a',
    min: 1, max: 80, sorteadas: 7, apostaMin: 10, apostaMax: 10, precoBase: 3.5, precoFixo: true,
    faixas: [7, 6, 5, 4, 3], colunas: 10, extra: 'time', dias: 'Ter · Qui · Dom',
  },
  diadesorte: {
    id: 'diadesorte', nome: 'Dia de Sorte', cor: '#cb852b',
    min: 1, max: 31, sorteadas: 7, apostaMin: 7, apostaMax: 15, precoBase: 2.5,
    faixas: [7, 6, 5, 4], colunas: 7, extra: 'mes', dias: 'Seg a Sex · Dom',
  },
  supersete: {
    id: 'supersete', nome: 'Super Sete', cor: '#6b9a1f',
    min: 0, max: 9, sorteadas: 7, apostaMin: 7, apostaMax: 21, precoBase: 3.0, colunasSS: 7,
    faixas: [7, 6, 5, 4, 3], colunas: 7, dias: 'Seg · Qua · Sex',
  },
  maismilionaria: {
    id: 'maismilionaria', nome: '+Milionária', cor: '#2e3078',
    min: 1, max: 50, sorteadas: 6, apostaMin: 6, apostaMax: 12, precoBase: 6.0,
    trevos: { min: 1, max: 6, sorteados: 2, apostaMin: 2, apostaMax: 6 },
    faixas: [6, 5, 4, 3, 2], colunas: 10, dias: 'Qua · Sex · Dom',
  },
};

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** "dd/mm/aaaa" → momento do sorteio: 21h de Brasília; aos domingos, 11h. */
export function dataSorteio(str) {
  if (!str) return null;
  const [d, m, a] = str.split('/').map(Number);
  const domingo = new Date(Date.UTC(a, m - 1, d)).getUTCDay() === 0;
  return new Date(Date.UTC(a, m - 1, d, (domingo ? 11 : 21) + 3)); // Brasília = UTC−3
}

export function comb(n, k) {
  if (k < 0 || k > n) return 0;
  k = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

/** Custo de uma aposta com `n` dezenas (e `t` trevos na +Milionária). */
export function custoAposta(cfg, n, t = 2) {
  if (cfg.precoFixo) return cfg.precoBase;
  if (cfg.colunasSS) {
    // Super Sete: cada coluna pode ter 1 a 3 números; aqui `n` = produto das qtds por coluna
    return cfg.precoBase * n;
  }
  if (cfg.trevos) return comb(n, 6) * comb(t, 2) * cfg.precoBase;
  return comb(n, cfg.sorteadas) * cfg.precoBase;
}

/** Probabilidade (1 em X) de acertar o prêmio máximo com uma aposta simples. */
export function chancePremioMaximo(cfg, n = cfg.apostaMin) {
  if (cfg.id === 'lotomania') return comb(100, 20) / comb(50, 20);
  if (cfg.colunasSS) return Math.pow(10, 7);
  if (cfg.trevos) return comb(50, 6) / comb(n, 6) * 15;
  const total = comb(cfg.max - cfg.min + 1, cfg.sorteadas);
  return total / comb(n, cfg.sorteadas);
}

export const pad = (n) => String(n).padStart(2, '0');
