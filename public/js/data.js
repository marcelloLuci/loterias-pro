// Camada de dados: usa o servidor local quando existe (PC) e, no celular,
// acessa direto a API oficial da Caixa e o espelho do histórico (ambos liberam CORS).
import { OFICIAL, ESPELHO, normalizaOficial, metaOficial, normalizaEspelho, metaEspelho } from './normaliza.js';

let modo = null; // 'servidor' | 'direto'

async function getJSON(url, timeout = 25000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.erro || j?.message || `HTTP ${r.status}`);
    return j;
  } finally { clearTimeout(t); }
}

export async function detectarModo() {
  if (modo) return modo;
  try {
    const r = await fetch('api/status', { signal: AbortSignal.timeout(2500) });
    modo = r.ok && (r.headers.get('content-type') || '').includes('json') ? 'servidor' : 'direto';
  } catch { modo = 'direto'; }
  return modo;
}

// pacote de histórico embutido no app (rápido, funciona offline)
const pacotes = new Map();
function lerPacote(lot) {
  if (!pacotes.has(lot)) {
    pacotes.set(lot, getJSON(`dados/${lot}.json`, 30000).catch((e) => { pacotes.delete(lot); throw e; }));
  }
  return pacotes.get(lot);
}

export async function obterUltimo(lot) {
  if (await detectarModo() === 'servidor') return getJSON(`api/${lot}/ultimo`);
  try {
    const d = await getJSON(`${OFICIAL}/${lot}`, 15000);
    return { sorteio: normalizaOficial(d, lot), meta: metaOficial(d) };
  } catch { /* tenta o espelho */ }
  try {
    const d = await getJSON(`${ESPELHO}/${lot}/latest`, 20000);
    return { sorteio: normalizaEspelho(d, lot), meta: metaEspelho(d), aviso: 'API oficial indisponível — usando espelho' };
  } catch { /* sem rede: último resultado do pacote */ }
  const p = await lerPacote(lot);
  return { sorteio: p.sorteios[p.sorteios.length - 1], meta: p.meta, offline: true };
}

/** Detalhes completos de um concurso (o pacote embutido só traz o essencial). */
export async function obterConcurso(lot, n) {
  if (await detectarModo() === 'servidor') return getJSON(`api/${lot}/concurso/${n}`);
  try { return normalizaOficial(await getJSON(`${OFICIAL}/${lot}/${n}`, 15000), lot); } catch { /* tenta o espelho */ }
  return normalizaEspelho(await getJSON(`${ESPELHO}/${lot}/${n}`, 20000), lot);
}

export async function obterHistorico(lot, forcar = false) {
  if (await detectarModo() === 'servidor') return getJSON(`api/${lot}/historico${forcar ? '?forcar=1' : ''}`, 120000);
  const mapa = new Map();
  let meta = null;
  // 1) pacote de histórico embutido no app
  try {
    const pacote = await lerPacote(lot);
    pacote.sorteios.forEach((s) => mapa.set(s.concurso, s));
    meta = pacote.meta;
  } catch { /* sem pacote: cai no espelho abaixo */ }

  // 2) completa com os concursos que saíram depois do pacote, direto da Caixa
  let ultimo = null;
  try { ultimo = await obterUltimo(lot); } catch { /* offline */ }
  if (ultimo && !ultimo.offline) {
    mapa.set(ultimo.sorteio.concurso, ultimo.sorteio);
    meta = ultimo.meta || meta;
    const faltando = [];
    for (let n = ultimo.sorteio.concurso - 1; n >= 1 && faltando.length < 400; n--) if (!mapa.has(n)) faltando.push(n);
    if (faltando.length > 120 || !mapa.size) {
      try {
        const lista = await getJSON(`${ESPELHO}/${lot}`, 120000);
        for (const d of lista) if (!mapa.has(d.concurso)) mapa.set(d.concurso, normalizaEspelho(d, lot));
        if (!meta && lista[0]) meta = metaEspelho(lista[0]);
      } catch { /* segue com o que tem */ }
    } else if (faltando.length) {
      let i = 0;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (i < faltando.length) {
          const n = faltando[i++];
          try { mapa.set(n, normalizaOficial(await getJSON(`${OFICIAL}/${lot}/${n}`, 15000), lot)); } catch { /* ignora */ }
        }
      }));
    }
  }
  if (!mapa.size) throw new Error('sem conexão e sem dados salvos');
  const sorteios = [...mapa.values()].sort((a, b) => a.concurso - b.concurso);
  return { loteria: lot, meta, total: sorteios.length, sorteios };
}

export async function obterNoticias(lot) {
  if (await detectarModo() === 'servidor') return getJSON(`api/${lot}/noticias`);
  return null; // o Google Notícias não libera acesso direto do navegador
}
