// Acrescenta os concursos novos ao histórico embutido (public/dados), direto da Caixa
// ou, se ela não responder, do espelho público. Também refaz concursos com dados inválidos.
// Uso: npm run atualizar   (roda sozinho todo dia pelo GitHub Actions)
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOTERIAS } from '../public/js/config.js';
import { OFICIAL, ESPELHO, normalizaOficial, metaOficial, normalizaEspelho, metaEspelho } from '../public/js/normaliza.js';
import { PASTA_DADOS, enxugar, gravarPacote, gravarIndice } from './pacote.mjs';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'pt-BR,pt;q=0.9',
};

async function baixarJSON(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
  return r.json();
}

export function sorteioValido(cfg, s) {
  const ok = (d) => Array.isArray(d) && d.length === cfg.sorteadas
    && d.every((n) => Number.isInteger(n) && n >= cfg.min && n <= cfg.max)
    && (cfg.colunasSS || new Set(d).size === d.length);
  const trevosOk = !cfg.trevos || (s?.trevos?.length === cfg.trevos.sorteados
    && s.trevos.every((t) => t >= cfg.trevos.min && t <= cfg.trevos.max));
  return Number.isInteger(s?.concurso) && /^\d{2}\/\d{2}\/\d{4}$/.test(s.data || '') && ok(s.dezenas)
    && (!cfg.duplo || ok(s.dezenas2)) && trevosOk;
}

/** Devolve { meta, sorteios, novos } ou lança erro se nenhuma fonte responder. */
export async function atualizar(lot, pacote, getJSON = baixarJSON) {
  const cfg = LOTERIAS[lot];
  const mapa = new Map(pacote.sorteios.map((s) => [s.concurso, s]));
  let ultimo;
  try {
    const d = await getJSON(`${OFICIAL}/${lot}`);
    ultimo = { sorteio: normalizaOficial(d, lot), meta: metaOficial(d) };
  } catch {
    const d = await getJSON(`${ESPELHO}/${lot}/latest`);
    ultimo = { sorteio: normalizaEspelho(d, lot), meta: metaEspelho(d) };
  }
  if (!sorteioValido(cfg, ultimo.sorteio)) throw new Error('último resultado veio incompleto');

  const conhecido = Math.max(0, ...mapa.keys());
  let novos = 0;
  const guardar = (s) => {
    if (!sorteioValido(cfg, s)) return;
    const antigo = mapa.get(s.concurso);
    if (!sorteioValido(cfg, antigo)) novos++;
    // resposta sem rateio não apaga o que já estava salvo
    mapa.set(s.concurso, !s.premiacoes?.length && antigo?.premiacoes?.length ? { ...s, premiacoes: antigo.premiacoes } : s);
  };
  guardar(ultimo.sorteio);

  const pendentes = () => {
    const lista = [];
    for (let n = 1; n <= ultimo.sorteio.concurso; n++) if (!sorteioValido(cfg, mapa.get(n))) lista.push(n);
    return lista;
  };
  if (pendentes().length > 40) {
    try {
      for (const d of await getJSON(`${ESPELHO}/${lot}`)) {
        if (!sorteioValido(cfg, mapa.get(d.concurso))) guardar(normalizaEspelho(d, lot));
      }
    } catch { /* segue com a Caixa, concurso a concurso */ }
  }
  for (const n of pendentes().slice(-40)) {
    try { guardar(normalizaOficial(await getJSON(`${OFICIAL}/${lot}/${n}`), lot)); continue; } catch { /* espelho */ }
    try { guardar(normalizaEspelho(await getJSON(`${ESPELHO}/${lot}/${n}`), lot)); } catch { /* fica para amanhã */ }
  }
  // fonte atrasada não pode voltar o "próximo concurso" para trás
  const meta = ultimo.sorteio.concurso >= conhecido ? ultimo.meta : pacote.meta;
  return { meta, sorteios: enxugar([...mapa.values()]), novos };
}

async function principal() {
  const indice = {};
  let falhas = 0;
  for (const lot of Object.keys(LOTERIAS)) {
    const pacote = JSON.parse(await fs.readFile(path.join(PASTA_DADOS, `${lot}.json`), 'utf8'));
    let atual = pacote;
    try {
      const r = await atualizar(lot, pacote);
      if (JSON.stringify([r.meta, r.sorteios]) !== JSON.stringify([pacote.meta, pacote.sorteios])) {
        await gravarPacote(lot, r.meta, r.sorteios);
        atual = r;
        console.log(`✔ ${lot}: ${r.novos} concurso(s) novo(s)`);
      } else console.log(`= ${lot}: sem novidades`);
    } catch (e) {
      falhas++;
      console.log(`✘ ${lot}: ${e.message}`);
    }
    const s = atual.sorteios;
    indice[lot] = { ultimo: s[s.length - 1].concurso, total: s.length };
  }
  const anterior = JSON.parse(await fs.readFile(path.join(PASTA_DADOS, 'indice.json'), 'utf8'));
  if (JSON.stringify(anterior.loterias) !== JSON.stringify(indice)) await gravarIndice(indice);
  if (falhas === Object.keys(LOTERIAS).length) {
    console.log('Nenhuma fonte respondeu.');
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await principal();
