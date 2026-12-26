// Loterias PRO — servidor local (Node 18+, sem dependências)
// - Integra a API oficial das Loterias Caixa (servicebus2.caixa.gov.br)
// - Usa uma API pública espelho para baixar o histórico completo de uma vez
// - Mantém cache em disco (pasta ./data) e atualiza sozinho
// - Agrega notícias/palpites via Google Notícias (RSS)

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOTERIAS } from './public/js/config.js';
import { OFICIAL, ESPELHO, normalizaOficial, metaOficial, normalizaEspelho } from './public/js/normaliza.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');
const PORT = Number(process.env.PORT) || 3000;

const TTL_HISTORICO = 10 * 60 * 1000; // revalida histórico a cada 10 min
const TTL_ULTIMO = 60 * 1000;         // resultado mais recente: 1 min
const TTL_NOTICIAS = 30 * 60 * 1000;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'pt-BR,pt;q=0.9',
};

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);

// ------------------------------------------------------------------ HTTP util
async function getJSON(url, timeout = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers: HEADERS, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function getText(url, timeout = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers: { ...HEADERS, Accept: '*/*' }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}


// ------------------------------------------------------------------- cache
const memoria = new Map();      // lot -> { atualizado, sorteios: Map(concurso -> sorteio), meta }
const emAndamento = new Map();  // dedup de requisições simultâneas
const progresso = {};           // lot -> texto de status

async function lerDisco(lot) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(DATA, `${lot}.json`), 'utf8'));
    return { atualizado: raw.atualizado || 0, meta: raw.meta || null, sorteios: new Map(raw.sorteios.map((s) => [s.concurso, s])) };
  } catch {
    return { atualizado: 0, meta: null, sorteios: new Map() };
  }
}

async function salvarDisco(lot, db) {
  await fs.mkdir(DATA, { recursive: true });
  const sorteios = [...db.sorteios.values()].sort((a, b) => a.concurso - b.concurso);
  await fs.writeFile(path.join(DATA, `${lot}.json`), JSON.stringify({ atualizado: db.atualizado, meta: db.meta, sorteios }));
}

async function ultimoOficial(lot) {
  const d = await getJSON(`${OFICIAL}/${lot}`);
  return { sorteio: normalizaOficial(d, lot), meta: metaOficial(d) };
}

async function poolLimitado(itens, limite, fn) {
  let i = 0;
  const workers = Array.from({ length: limite }, async () => {
    while (i < itens.length) {
      const idx = i++;
      try { await fn(itens[idx], idx); } catch { /* ignora falha individual */ }
    }
  });
  await Promise.all(workers);
}

async function atualizarHistorico(lot, forcar = false) {
  let db = memoria.get(lot);
  if (!db) { db = await lerDisco(lot); memoria.set(lot, db); }
  if (!forcar && db.sorteios.size && Date.now() - db.atualizado < TTL_HISTORICO) return db;

  const chave = `hist:${lot}`;
  if (emAndamento.has(chave)) return emAndamento.get(chave);

  const job = (async () => {
    progresso[lot] = 'Consultando API oficial da Caixa…';
    let ultimo = null;
    try {
      ultimo = await ultimoOficial(lot);
      db.meta = ultimo.meta;
      db.sorteios.set(ultimo.sorteio.concurso, ultimo.sorteio);
    } catch (e) {
      log(`[${lot}] oficial indisponível: ${e.message}`);
    }

    const maxConhecido = Math.max(0, ...db.sorteios.keys());
    const alvo = ultimo?.sorteio.concurso || maxConhecido;
    const faltando = [];
    for (let n = 1; n <= alvo; n++) if (!db.sorteios.has(n)) faltando.push(n);

    // Muitos faltando? baixa o histórico completo do espelho numa tacada só
    if (faltando.length > 40 || !ultimo) {
      progresso[lot] = 'Baixando histórico completo…';
      try {
        const lista = await getJSON(`${ESPELHO}/${lot}`, 60000);
        for (const d of lista) {
          const s = normalizaEspelho(d, lot);
          const existente = db.sorteios.get(s.concurso);
          if (!existente || existente.fonte !== 'oficial') db.sorteios.set(s.concurso, s);
        }
        if (!db.meta && lista[0]) {
          const d = lista.reduce((a, b) => (b.concurso > a.concurso ? b : a));
          db.meta = {
            concurso: d.concurso, proximoConcurso: d.proximoConcurso, dataProximoConcurso: d.dataProximoConcurso,
            valorEstimadoProximoConcurso: d.valorEstimadoProximoConcurso, acumulado: d.acumulou, fonte: 'espelho',
          };
        }
      } catch (e) {
        log(`[${lot}] espelho indisponível: ${e.message}`);
      }
    }

    // O que ainda faltar, busca concurso a concurso na API oficial
    const ainda = [];
    for (let n = 1; n <= alvo; n++) if (!db.sorteios.has(n)) ainda.push(n);
    if (ainda.length && ultimo) {
      let feitos = 0;
      await poolLimitado(ainda, 6, async (n) => {
        const d = await getJSON(`${OFICIAL}/${lot}/${n}`, 15000);
        db.sorteios.set(n, normalizaOficial(d, lot));
        feitos++;
        if (feitos % 25 === 0) progresso[lot] = `Baixando concursos da Caixa: ${feitos}/${ainda.length}`;
      });
    }

    if (db.sorteios.size) {
      db.atualizado = Date.now();
      await salvarDisco(lot, db).catch((e) => log('erro ao salvar', e.message));
    }
    progresso[lot] = null;
    log(`[${lot}] histórico: ${db.sorteios.size} concursos`);
    return db;
  })().finally(() => emAndamento.delete(chave));

  emAndamento.set(chave, job);
  return job;
}

const cacheUltimo = new Map();
async function obterUltimo(lot) {
  const c = cacheUltimo.get(lot);
  if (c && Date.now() - c.t < TTL_ULTIMO) return c.v;
  try {
    const v = await ultimoOficial(lot);
    cacheUltimo.set(lot, { t: Date.now(), v });
    const db = memoria.get(lot);
    if (db && !db.sorteios.has(v.sorteio.concurso)) {
      db.sorteios.set(v.sorteio.concurso, v.sorteio);
      db.meta = v.meta;
      salvarDisco(lot, db).catch(() => {});
    } else if (db) db.meta = v.meta;
    return v;
  } catch (e) {
    const db = await atualizarHistorico(lot);
    const ult = [...db.sorteios.values()].reduce((a, b) => (!a || b.concurso > a.concurso ? b : a), null);
    if (!ult) throw e;
    return { sorteio: ult, meta: db.meta, aviso: 'API oficial indisponível — usando cache' };
  }
}

// ----------------------------------------------------------------- notícias
const cacheNoticias = new Map();
async function noticias(lot) {
  const c = cacheNoticias.get(lot);
  if (c && Date.now() - c.t < TTL_NOTICIAS) return c.v;
  const nome = LOTERIAS[lot].nome;
  const q = encodeURIComponent(`${nome} palpites OR resultado OR prêmio`);
  const xml = await getText(`https://news.google.com/rss/search?q=${q}&hl=pt-BR&gl=BR&ceid=BR:pt-419`);
  const itens = [];
  const decode = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = (t) => { const r = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return r ? decode(r[1]) : ''; };
    itens.push({ titulo: tag('title'), link: tag('link'), data: tag('pubDate'), fonte: tag('source') });
    if (itens.length >= 25) break;
  }
  cacheNoticias.set(lot, { t: Date.now(), v: itens });
  return itens;
}

// -------------------------------------------------------------------- rotas
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function enviarJSON(res, status, obj) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function estatico(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const arquivo = path.normalize(path.join(PUBLIC, p));
  if (!arquivo.startsWith(PUBLIC + path.sep)) return enviarJSON(res, 403, { erro: 'proibido' });
  try {
    const buf = await fs.readFile(arquivo);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(arquivo)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  } catch {
    enviarJSON(res, 404, { erro: 'não encontrado' });
  }
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'); // o cabeçalho Host pode vir malformado
  const partes = url.pathname.split('/').filter(Boolean);
  try {
    if (partes[0] !== 'api') return await estatico(req, res, url);

    if (partes[1] === 'status') {
      return enviarJSON(res, 200, {
        progresso,
        cache: Object.fromEntries([...memoria].map(([k, v]) => [k, { concursos: v.sorteios.size, atualizado: v.atualizado }])),
      });
    }

    const lot = partes[1];
    if (!LOTERIAS[lot]) return enviarJSON(res, 404, { erro: 'modalidade desconhecida' });
    const acao = partes[2];

    if (acao === 'historico') {
      const db = await atualizarHistorico(lot, url.searchParams.get('forcar') === '1');
      const sorteios = [...db.sorteios.values()].sort((a, b) => a.concurso - b.concurso);
      return enviarJSON(res, 200, { loteria: lot, atualizado: db.atualizado, meta: db.meta, total: sorteios.length, sorteios });
    }
    if (acao === 'ultimo') return enviarJSON(res, 200, await obterUltimo(lot));
    if (acao === 'concurso' && partes[3]) {
      const n = parseInt(partes[3], 10);
      const db = await atualizarHistorico(lot);
      if (db.sorteios.has(n)) return enviarJSON(res, 200, db.sorteios.get(n));
      const d = await getJSON(`${OFICIAL}/${lot}/${n}`);
      return enviarJSON(res, 200, normalizaOficial(d, lot));
    }
    if (acao === 'noticias') return enviarJSON(res, 200, await noticias(lot));

    enviarJSON(res, 404, { erro: 'rota desconhecida' });
  } catch (e) {
    log('erro', req.url, e.message);
    enviarJSON(res, 502, { erro: e.message });
  }
});

servidor.listen(PORT, () => {
  log(`Loterias PRO rodando em http://localhost:${PORT}`);
  // pré-aquece o cache das modalidades em segundo plano
  (async () => {
    for (const lot of Object.keys(LOTERIAS)) {
      await atualizarHistorico(lot).catch((e) => log(`[${lot}] falha no pré-carregamento: ${e.message}`));
    }
  })();
});

// atualização periódica em segundo plano
setInterval(() => {
  for (const lot of memoria.keys()) atualizarHistorico(lot, true).catch(() => {});
}, 15 * 60 * 1000);
