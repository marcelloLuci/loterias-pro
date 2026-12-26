// Gera o "pacote de histórico" embutido no app (public/dados/*.json) a partir do cache do servidor (./data).
// Uso: node server.js (uma vez, para baixar tudo)  →  node tools/exportar-dados.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { LOTERIAS } from '../public/js/config.js';
import { PASTA_DADOS, enxugar, gravarPacote, gravarIndice } from './pacote.mjs';

const cache = path.join(PASTA_DADOS, '..', '..', 'data');
await fs.mkdir(PASTA_DADOS, { recursive: true });

const indice = {};
for (const lot of Object.keys(LOTERIAS)) {
  let raw;
  try { raw = JSON.parse(await fs.readFile(path.join(cache, `${lot}.json`), 'utf8')); } catch {
    console.log(`- ${lot}: sem cache em ./data (rode o servidor antes)`);
    continue;
  }
  const s = enxugar(raw.sorteios);
  const tamanho = await gravarPacote(lot, raw.meta, s);
  indice[lot] = { ultimo: s[s.length - 1].concurso, total: s.length };
  console.log(`✔ ${lot}: ${s.length} concursos, ${(tamanho / 1024).toFixed(0)} KB`);
}
await gravarIndice(indice);
