// Formato do pacote de histórico embutido no app (public/dados/*.json).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PASTA_DADOS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'dados');

/** Só os campos essenciais; prêmios detalhados apenas dos 300 últimos (usados no backtest). */
export function enxugar(sorteios) {
  const ordenados = [...sorteios].sort((a, b) => a.concurso - b.concurso);
  const corte = ordenados.length - 300;
  return ordenados.map((x, i) => ({
    concurso: x.concurso, data: x.data, dezenas: x.dezenas, dezenas2: x.dezenas2 || null, trevos: x.trevos || null,
    time: x.time || null, mes: x.mes || null, acumulou: x.acumulou,
    premiacoes: i >= corte ? x.premiacoes || [] : [],
  }));
}

export async function gravarPacote(lot, meta, sorteios, pasta = PASTA_DADOS) {
  const json = JSON.stringify({ gerado: Date.now(), meta, sorteios });
  await fs.writeFile(path.join(pasta, `${lot}.json`), json);
  return json.length;
}

export async function gravarIndice(loterias, pasta = PASTA_DADOS) {
  await fs.writeFile(path.join(pasta, 'indice.json'), JSON.stringify({ gerado: Date.now(), loterias }));
}
