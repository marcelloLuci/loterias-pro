// Normalização dos dados das APIs (compartilhado entre servidor e app).
import { LOTERIAS } from './config.js';

export const OFICIAL = 'https://servicebus2.caixa.gov.br/portaldeloterias/api';
export const ESPELHO = 'https://loteriascaixa-api.herokuapp.com/api';

// lista vazia vira null: é assim que a tela sabe que a loteria não tem aquele campo
const nums = (a) => {
  const v = Array.isArray(a) ? a.map((x) => parseInt(x, 10)).filter((x) => !Number.isNaN(x)) : [];
  return v.length ? v : null;
};
const limpa = (s) => {
  if (typeof s !== 'string') return null;
  const v = s.replace(/\u0000/g, '').trim();
  return v || null;
};

export function normalizaOficial(d, lot) {
  const cfg = LOTERIAS[lot];
  let dezenas = nums(d.listaDezenas) || [];
  if (cfg.colunasSS) dezenas = nums(d.dezenasSorteadasOrdemSorteio) || dezenas;
  const extra = limpa(d.nomeTimeCoracaoMesSorte);
  return {
    concurso: d.numero,
    data: d.dataApuracao,
    dezenas,
    ordem: nums(d.dezenasSorteadasOrdemSorteio),
    dezenas2: nums(d.listaDezenasSegundoSorteio),
    trevos: nums(d.trevosSorteados),
    time: cfg.extra === 'time' ? extra : null,
    mes: cfg.extra === 'mes' ? extra : null,
    acumulou: !!d.acumulado,
    local: limpa(d.nomeMunicipioUFSorteio),
    arrecadado: d.valorArrecadado ?? null,
    premiacoes: (d.listaRateioPremio || []).map((p) => ({
      descricao: p.descricaoFaixa, faixa: p.faixa, ganhadores: p.numeroDeGanhadores, valor: p.valorPremio,
    })),
    ganhadoresLocal: (d.listaMunicipioUFGanhadores || []).map((g) => ({
      municipio: limpa(g.municipio), uf: g.uf, ganhadores: g.ganhadores,
    })),
    fonte: 'oficial',
  };
}

export function metaOficial(d) {
  return {
    concurso: d.numero,
    proximoConcurso: d.numeroConcursoProximo,
    dataProximoConcurso: d.dataProximoConcurso,
    valorEstimadoProximoConcurso: d.valorEstimadoProximoConcurso,
    valorAcumuladoProximoConcurso: d.valorAcumuladoProximoConcurso,
    acumulado: d.acumulado,
    especial: d.valorAcumuladoConcursoEspecial,
    fonte: 'oficial',
  };
}

export function normalizaEspelho(d, lot) {
  const cfg = LOTERIAS[lot];
  let dezenas = nums(d.dezenas) || [];
  let dezenas2 = null;
  if (cfg.duplo && dezenas.length >= 12) {
    dezenas2 = dezenas.slice(6, 12);
    dezenas = dezenas.slice(0, 6);
  }
  if (cfg.colunasSS) dezenas = nums(d.dezenasOrdemSorteio) || dezenas;
  return {
    concurso: d.concurso,
    data: d.data,
    dezenas,
    ordem: nums(d.dezenasOrdemSorteio),
    dezenas2,
    trevos: nums(d.trevos),
    time: limpa(d.timeCoracao),
    mes: limpa(d.mesSorte),
    acumulou: !!d.acumulou,
    local: limpa(d.local),
    arrecadado: null,
    premiacoes: (d.premiacoes || []).map((p) => ({
      descricao: p.descricao, faixa: p.faixa, ganhadores: p.ganhadores, valor: p.valorPremio,
    })),
    ganhadoresLocal: [],
    fonte: 'espelho',
  };
}

export function metaEspelho(d) {
  return {
    concurso: d.concurso, proximoConcurso: d.proximoConcurso, dataProximoConcurso: d.dataProximoConcurso,
    valorEstimadoProximoConcurso: d.valorEstimadoProximoConcurso, acumulado: d.acumulou, fonte: 'espelho',
  };
}
