import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarBackup, lerBackup, juntar } from '../public/js/backup.js';
import { atualizar } from '../tools/atualizar-dados.mjs';
import { OFICIAL, normalizaOficial } from '../public/js/normaliza.js';

test('backup: vai e volta, inclusive com BOM', () => {
  const jogo = { dezenas: [1, 2, 3, 4, 5, 6], concurso: 3100, criado: 1, custo: 6 };
  const texto = `\uFEFF${JSON.stringify(montarBackup((lot) => (lot === 'megasena' ? [jogo] : [])))}`;
  assert.deepEqual(lerBackup(texto), { megasena: [jogo] });
});

test('backup: descarta jogos inválidos e campos estranhos', () => {
  const jogos = { megasena: [
    { dezenas: [1, 2, 3, 4, 5, '<img>'] },
    { dezenas: [1, 2, 3, 4, 5, 99] },
    { dezenas: [1, 2, 3, 4, 5, 6], concurso: '<script>', outro: 1 },
  ] };
  assert.deepEqual(lerBackup(JSON.stringify({ app: 'loterias-pro', jogos })), { megasena: [{ dezenas: [1, 2, 3, 4, 5, 6], concurso: null }] });
  assert.throws(() => lerBackup('{"a":1}'), /não é um backup/);
});

test('backup: restaurar não duplica o que já está salvo', () => {
  const a = { dezenas: [1, 2, 3, 4, 5, 6], concurso: 1 };
  const b = { dezenas: [7, 8, 9, 10, 11, 12], concurso: 1 };
  assert.deepEqual(juntar([a], [a, b]), { lista: [a, b], adicionados: 1 });
});

const caixa = (numero, dezenas) => ({ numero, dataApuracao: '01/01/2026', listaDezenas: dezenas.map(String), numeroConcursoProximo: numero + 1 });

test('atualização: acrescenta os novos e refaz concurso com dezenas a mais', async () => {
  const base = { data: '01/01/2026', dezenas: [1, 2, 3, 4, 5, 6] };
  const pacote = { meta: {}, sorteios: [{ concurso: 1, ...base }, { concurso: 2, ...base, dezenas: [1, 2, 3, 4, 5, 6, 7] }] };
  const respostas = {
    [`${OFICIAL}/megasena`]: caixa(4, [10, 20, 30, 40, 50, 60]),
    [`${OFICIAL}/megasena/2`]: caixa(2, [2, 4, 6, 8, 10, 12]),
    [`${OFICIAL}/megasena/3`]: caixa(3, [3, 6, 9, 12, 15, 18]),
  };
  const r = await atualizar('megasena', pacote, async (url) => respostas[url] ?? assert.fail(url));
  assert.deepEqual(r.sorteios.map((s) => [s.concurso, s.dezenas.length]), [[1, 6], [2, 6], [3, 6], [4, 6]]);
  assert.equal(r.novos, 3);
  assert.equal(r.meta.proximoConcurso, 5);
});

test('atualização: sem nenhuma fonte, falha sem mexer nos dados', async () => {
  await assert.rejects(atualizar('megasena', { meta: {}, sorteios: [] }, async () => { throw new Error('fora do ar'); }), /fora do ar/);
});

test('atualização: espelho fora do ar não impede, e rateio salvo não se perde', async () => {
  const premiacoes = [{ descricao: '6 acertos', faixa: 1, ganhadores: 1, valor: 10 }];
  const pacote = { meta: {}, sorteios: [{ concurso: 100, data: '01/01/2026', dezenas: [1, 2, 3, 4, 5, 6], premiacoes }] };
  const r = await atualizar('megasena', pacote, async (url) => {
    if (url === `${OFICIAL}/megasena`) return caixa(100, [1, 2, 3, 4, 5, 6]);
    const n = Number(url.startsWith(`${OFICIAL}/megasena/`) && url.split('/').pop());
    if (n) return caixa(n, [1, 2, 3, 4, 5, 6]);
    throw new Error('espelho fora do ar');
  });
  assert.equal(r.sorteios.length, 41);
  assert.deepEqual(r.sorteios.at(-1).premiacoes, premiacoes);
});

test('atualização: +Milionária sem trevos não entra no histórico', async () => {
  await assert.rejects(atualizar('maismilionaria', { meta: {}, sorteios: [] }, async () => caixa(1, [1, 2, 3, 4, 5, 6])), /incompleto/);
});

test('lista vazia da Caixa não vira campo de trevos ou 2º sorteio', () => {
  const s = normalizaOficial({ ...caixa(1, [1, 2, 3, 4, 5, 6]), trevosSorteados: [], listaDezenasSegundoSorteio: [] }, 'megasena');
  assert.equal(s.trevos, null);
  assert.equal(s.dezenas2, null);
});
