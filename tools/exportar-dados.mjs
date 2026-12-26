// Gera o "pacote de histórico" embutido no app (public/dados/*.json) a partir do cache do servidor (./data).
// Uso: node server.js (uma vez, para baixar tudo)  →  node tools/exportar-dados.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOTERIAS } from '../public/js/config.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const saida = path.join(raiz, 'public', 'dados');
await fs.mkdir(saida, { recursive: true });

const indice = {};
for (const lot of Object.keys(LOTERIAS)) {
  let raw;
  try { raw = JSON.parse(await fs.readFile(path.join(raiz, 'data', `${lot}.json`), 'utf8')); } catch {
    console.log(`- ${lot}: sem cache em ./data (rode o servidor antes)`);
    continue;
  }
  const s = raw.sorteios.sort((a, b) => a.concurso - b.concurso);
  const corte = s.length - 300; // prêmios detalhados só dos 300 últimos (usados no backtest)
  const enxuto = s.map((x, i) => ({
    concurso: x.concurso, data: x.data, dezenas: x.dezenas, dezenas2: x.dezenas2 || null, trevos: x.trevos || null,
    time: x.time || null, mes: x.mes || null, acumulou: x.acumulou,
    premiacoes: i >= corte ? x.premiacoes : [],
  }));
  const json = JSON.stringify({ gerado: Date.now(), meta: raw.meta, sorteios: enxuto });
  await fs.writeFile(path.join(saida, `${lot}.json`), json);
  indice[lot] = { ultimo: s[s.length - 1].concurso, total: s.length };
  console.log(`✔ ${lot}: ${s.length} concursos, ${(json.length / 1024).toFixed(0)} KB`);
}
await fs.writeFile(path.join(saida, 'indice.json'), JSON.stringify({ gerado: Date.now(), loterias: indice }));
