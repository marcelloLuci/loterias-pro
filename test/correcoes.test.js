import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOTERIAS as L, dataSorteio } from '../public/js/config.js';
import { parseJogos, conferirJogo } from '../public/js/conferir.js';
import { analisar } from '../public/js/stats.js';
import { backtest } from '../public/js/generator.js';
import { otimizarCobertura } from '../public/js/cobertura.js';

const historico = (lot) => JSON.parse(fs.readFileSync(new URL(`../public/dados/${lot}.json`, import.meta.url))).sorteios;

test('+Milionária: lê os trevos no formato "+ trevos 2 5"', () => {
  for (const linha of ['05 12 23 34 41 50 + trevos 2 5', '05 12 23 34 41 50 trevos 2 5', '05 12 23 34 41 50 + 2 5']) {
    assert.deepEqual(parseJogos(L.maismilionaria, linha).jogos[0].trevos, [2, 5], linha);
  }
});

test('+Milionária: 2 ou 3 acertos sem trevo não premiam', () => {
  const s = { dezenas: [1, 2, 3, 4, 5, 6], trevos: [1, 2] };
  const conf = (dezenas, trevos) => conferirJogo(L.maismilionaria, { dezenas, trevos }, s).premiado;
  assert.equal(conf([1, 2, 10, 11, 12, 13], [5, 6]), false);
  assert.equal(conf([1, 2, 3, 11, 12, 13], [5, 6]), false);
  assert.equal(conf([1, 2, 10, 11, 12, 13], [1, 6]), true);
  assert.equal(conf([1, 2, 3, 4, 12, 13], [5, 6]), true);
});

test('Dupla Sena: prêmio no 2º sorteio é reconhecido', () => {
  const s = { dezenas: [1, 2, 3, 4, 5, 6], dezenas2: [11, 12, 13, 14, 15, 16] };
  const r = conferirJogo(L.duplasena, { dezenas: s.dezenas2 }, s);
  assert.deepEqual(r.sorteios.map((x) => x.acertos), [0, 6]);
  assert.equal(r.premiado, true);
});

test('Time do Coração e Mês da Sorte são conferidos', () => {
  const t = parseJogos(L.timemania, '1 2 3 4 5 6 7 8 9 10 + SAO PAULO /SP').jogos[0];
  assert.equal(conferirJogo(L.timemania, t, { dezenas: [70, 71, 72, 73, 74, 75, 76], time: 'SÃO PAULO       /SP' }).premiado, true);
  const d = parseJogos(L.diadesorte, '1 2 3 4 5 6 7 + março').jogos[0];
  assert.equal(conferirJogo(L.diadesorte, d, { dezenas: [20, 21, 22, 23, 24, 25, 26], mes: 'Março' }).premiado, true);
});

test('linhas grandes demais são recusadas; Lotomania aceita 100 como 00', () => {
  const sessenta = Array.from({ length: 60 }, (_, i) => i + 1).join(' ');
  assert.deepEqual(parseJogos(L.megasena, sessenta).jogos, []);
  assert.equal(parseJogos(L.megasena, sessenta).ignoradas.length, 1);
  const lm = Array.from({ length: 50 }, (_, i) => i + 51).join(' ');
  assert.equal(parseJogos(L.lotomania, lm).jogos[0].dezenas[0], 0);
});

test('qui-quadrado considera o sorteio sem reposição', () => {
  // recorte fixo: o histórico cresce todo dia
  const a = analisar(L.lotofacil, historico('lotofacil').filter((s) => s.concurso <= 3863));
  assert.ok(a.pValor < 0.01, `p=${a.pValor}`);
});

test('nomes de time escritos de formas diferentes são agrupados', () => {
  const sorteios = ['PALMAS/TO', 'PALMAS           /TO', 'PALMAS /TO'].map((time, i) => ({ concurso: i + 1, dezenas: [1, 2, 3, 4, 5, 6, 7], time }));
  assert.deepEqual(analisar(L.timemania, sorteios).extras, [{ nome: 'PALMAS/TO', vezes: 3, atraso: 0 }]);
});

test('backtest da +Milionária estima o retorno por faixa de trevos', () => {
  const premiacoes = [{ descricao: '4 acertos + 2 trevos', ganhadores: 3, valor: 2000 }];
  const s = [{ concurso: 1, dezenas: [1, 2, 3, 4, 5, 6], trevos: [1, 2], premiacoes }];
  const bt = backtest(L.maismilionaria, [{ dezenas: [1, 2, 3, 4, 10, 11], trevos: [1, 2], custo: 6 }], s);
  assert.equal(bt.premiosEstimados, 2000);
});

test('horário do sorteio: 21h em dia de semana, 11h no domingo (Brasília)', () => {
  assert.equal(dataSorteio('28/12/2026').toISOString(), '2026-12-29T00:00:00.000Z');
  assert.equal(dataSorteio('27/12/2026').toISOString(), '2026-12-27T14:00:00.000Z');
});

test('cobertura conta os 2 sorteios da Dupla Sena', () => {
  const jogos = [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]].map((dezenas) => ({ dezenas }));
  const r = otimizarCobertura(L.duplasena, jogos, { tempoMs: 50 });
  // um sorteio só daria cerca de 3,8% para 2 jogos; com dois, cerca de 7,4%
  assert.ok(r.antes > 0.06 && r.antes < 0.09, `antes=${r.antes}`);
});
