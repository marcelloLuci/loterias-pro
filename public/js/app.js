import { LOTERIAS, comb, custoAposta, chancePremioMaximo, dataSorteio, pad } from './config.js';
import { analisar, chaveExtra, nomeExtra } from './stats.js';
import { parseJogos, conferirJogo } from './conferir.js';
import { montarBackup, lerBackup, juntar } from './backup.js';
import { ESTRATEGIAS, gerarJogos, fechamento, backtest, baselineAleatorio, avaliarFiltros, popularidade } from './generator.js';
import { planos, dividirIgual, probAposta } from './budget.js';
import { otimizarCobertura } from './cobertura.js';
import { obterHistorico, obterUltimo, obterConcurso, obterNoticias } from './data.js';

// ===================================================================== estado
const S = {
  lot: lerStore('lot', 'megasena'),
  secao: 'painel',
  hist: {},        // lot -> { t, sorteios, meta }
  ultimos: {},     // lot -> { sorteio, meta }
  analises: {},    // `${lot}:${janela}` -> análise
  janela: 0,
  gerados: [],
  marcas: new Map(),   // gerador: n -> 'fixa' | 'excl'
  grupo: new Set(),    // fechamento
  concursoVer: null,
  conferirConcurso: null,
};

// ===================================================================== utilidades
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: v >= 1e5 ? 0 : 2 }));
const brlCurto = (v) => {
  if (v == null) return '—';
  if (v >= 1e9) return `R$ ${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} bi`;
  if (v >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  return brl(v);
};
const int = (v) => Number(v).toLocaleString('pt-BR');
const cfgAtual = () => LOTERIAS[S.lot];

function lerStore(k, def) { try { const v = localStorage.getItem(`lp:${k}`); return v == null ? def : JSON.parse(v); } catch { return def; } }
function gravarStore(k, v) { try { localStorage.setItem(`lp:${k}`, JSON.stringify(v)); } catch { /* armazenamento indisponível */ } }

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2800);
}


function contagem(alvo) {
  const ms = alvo - Date.now();
  if (ms <= 0) return 'sorteio em andamento / apurando';
  const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1e3) % 60;
  return `${d ? `${d}d ` : ''}${pad(h)}h ${pad(m)}m ${pad(s)}s`;
}

function bolas(nums, { cor, acertou, peq, trevos } = {}) {
  const set = acertou ? new Set(acertou) : null;
  return nums.map((n) => `<span class="bola ${peq ? 'p' : ''} ${set && set.has(n) ? 'acerto' : ''} ${trevos ? 'trevo' : ''}" ${cor ? `style="--c:${cor}"` : ''}>${pad(n)}</span>`).join('');
}

function bolasJogo(cfg, jogo, sorteio) {
  if (cfg.colunasSS) {
    return `<div class="ss-colunas">${jogo.colunas.map((c, i) => `<div><b>C${i + 1}</b>${c.map((d) => `<span class="bola p ${sorteio && sorteio.dezenas[i] === d ? 'acerto' : ''}">${d}</span>`).join('')}</div>`).join('')}</div>`;
  }
  const linha = (acertou) => `<div class="bolas">${bolas(jogo.dezenas, { acertou, peq: jogo.dezenas.length > 15 })}</div>`;
  // Dupla Sena: uma linha por sorteio, para não misturar os acertos dos dois
  let h = cfg.duplo && sorteio?.dezenas2
    ? `<div>${[sorteio.dezenas, sorteio.dezenas2].map((d, i) => `<div style="display:flex;gap:6px;align-items:center;margin:3px 0"><small class="fraco">${i + 1}º</small>${linha(d)}</div>`).join('')}</div>`
    : linha(sorteio?.dezenas);
  if (jogo.trevos) h += `<div class="bolas">${bolas(jogo.trevos, { trevos: true, peq: true, acertou: sorteio?.trevos })}</div>`;
  if (jogo.extra) {
    const sorteado = sorteio && sorteio[cfg.extra === 'time' ? 'time' : 'mes'];
    const acertou = sorteado && chaveExtra(sorteado) === chaveExtra(jogo.extra);
    h += `<span class="selo ${acertou ? 'ok' : ''}">${cfg.extra === 'time' ? '⚽' : '📅'} ${esc(nomeExtra(jogo.extra))}${acertou ? ' ✔' : ''}</span>`;
  }
  return h;
}

function resumoAcertos(cfg, r) {
  const hits = r.sorteios.length > 1 ? r.sorteios.map((s, i) => `${i + 1}º: ${s.acertos}`).join(' · ') : r.sorteios[0].acertos;
  return `${hits} acertos${r.trevos != null ? ` + ${r.trevos} trevo(s)` : ''}`;
}

// ===================================================================== dados
const carregandoHist = new Map();
async function historico(lot, forcar = false) {
  const c = S.hist[lot];
  if (c && !forcar && Date.now() - c.t < 5 * 60e3) return c;
  if (carregandoHist.has(lot)) return carregandoHist.get(lot);
  const job = (async () => {
    const j = await obterHistorico(lot, forcar);
    S.hist[lot] = { t: Date.now(), sorteios: j.sorteios, meta: j.meta };
    for (const k of Object.keys(S.analises)) if (k.startsWith(`${lot}:`)) delete S.analises[k];
    return S.hist[lot];
  })().finally(() => carregandoHist.delete(lot));
  carregandoHist.set(lot, job);
  return job;
}

function analise(lot, janela = S.janela) {
  const k = `${lot}:${janela}`;
  if (!S.analises[k]) S.analises[k] = analisar(LOTERIAS[lot], S.hist[lot].sorteios, janela);
  return S.analises[k];
}

async function atualizarUltimos() {
  const lots = Object.keys(LOTERIAS);
  let okCount = 0;
  await Promise.all(lots.map(async (lot) => {
    try {
      const u = await obterUltimo(lot);
      const antes = S.ultimos[lot]?.sorteio?.concurso;
      // sem rede o pacote embutido só entra se não houver nada mais novo na tela
      if (u.offline && antes >= u.sorteio.concurso) return;
      S.ultimos[lot] = u;
      if (u.offline) return;
      okCount++;
      if (antes && u.sorteio.concurso > antes) {
        toast(`🎉 Novo resultado: ${LOTERIAS[lot].nome} concurso ${u.sorteio.concurso}`);
        if (S.hist[lot]) { await historico(lot, true); if (lot === S.lot) render(); }
      }
    } catch { /* mantém o anterior */ }
  }));
  const st = $('#status-fonte');
  st.innerHTML = okCount
    ? `<span class="ponto vivo"></span> ao vivo · Caixa · ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    : '<span class="ponto falha"></span> sem conexão com a Caixa · dados salvos';
  if (S.secao === 'painel') render();
}

// ===================================================================== gráficos (SVG)
function grafBarras(dados, { altura = 160, ref = null, rotulos = true, larguraMin = 0 } = {}) {
  const n = dados.length;
  const W = Math.max(larguraMin, n * 18), H = altura, pad0 = 18;
  const max = Math.max(...dados.map((d) => d.v), ref || 0) || 1;
  const bw = W / n;
  let s = `<svg viewBox="0 0 ${W} ${H + pad0}" preserveAspectRatio="none" role="img">`;
  s += `<line class="eixo" x1="0" y1="${H}" x2="${W}" y2="${H}"/>`;
  dados.forEach((d, i) => {
    const h = (d.v / max) * (H - 14);
    s += `<rect class="barra ${d.hl ? 'hl' : ''}" x="${i * bw + bw * 0.12}" y="${H - h}" width="${bw * 0.76}" height="${h}" rx="2"><title>${esc(d.l)}: ${esc(d.t ?? d.v)}</title></rect>`;
    if (rotulos && (n <= 40 || i % Math.ceil(n / 30) === 0)) s += `<text x="${i * bw + bw / 2}" y="${H + 13}" text-anchor="middle">${esc(d.l)}</text>`;
  });
  if (ref) { const y = H - (ref / max) * (H - 14); s += `<line class="ref" x1="0" y1="${y}" x2="${W}" y2="${y}"><title>esperado: ${ref.toFixed(1)}</title></line>`; }
  return `<div class="grafico">${s}</svg></div>`;
}

function grafHist(obj, faixa) {
  const ks = Object.keys(obj).map(Number).sort((a, b) => a - b);
  if (!ks.length) return '<p class="fraco">Sem dados.</p>';
  const tot = ks.reduce((s, k) => s + obj[k], 0);
  return grafBarras(ks.map((k) => ({ l: k, v: obj[k], t: `${obj[k]} (${((obj[k] / tot) * 100).toFixed(1)}%)`, hl: faixa && k >= faixa[0] && k <= faixa[1] })), { altura: 110 });
}

function grafSoma(somas, faixa) {
  if (!somas.length) return '';
  const mn = Math.min(...somas), mx = Math.max(...somas);
  const bins = 30, w = (mx - mn + 1) / bins;
  const cont = Array(bins).fill(0);
  somas.forEach((s) => { cont[Math.min(bins - 1, Math.floor((s - mn) / w))]++; });
  return grafBarras(cont.map((v, i) => {
    const lo = Math.round(mn + i * w);
    return { l: lo, v, t: `${lo}–${Math.round(mn + (i + 1) * w)}: ${v}`, hl: lo >= faixa[0] && lo <= faixa[1] };
  }), { altura: 110 });
}

function corCalor(t) {
  // 0 → azul frio, 1 → vermelho quente
  const h = 220 - 220 * t;
  return `hsl(${h} 70% 45%)`;
}

// ===================================================================== seletor e navegação
function renderSeletor() {
  $('#seletor-loteria').innerHTML = Object.values(LOTERIAS).map((l) =>
    `<button data-lot="${l.id}" class="${l.id === S.lot ? 'ativo' : ''}" style="--c:${l.cor}"><i></i>${l.nome}</button>`).join('');
  document.documentElement.style.setProperty('--c', cfgAtual().cor);
}

function irPara(secao, lot) {
  if (lot && lot !== S.lot) {
    S.lot = lot; gravarStore('lot', lot);
    S.gerados = []; S.fechados = null; S.coberturaInfo = null; S.marcas.clear(); S.grupo.clear(); S.concursoVer = null; S.conferirConcurso = null;
  }
  S.secao = secao;
  document.querySelectorAll('#secoes button').forEach((b) => b.classList.toggle('ativo', b.dataset.secao === secao));
  renderSeletor();
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (e) => {
  const sec = e.target.closest('[data-secao]');
  if (sec && sec.closest('#secoes')) return irPara(sec.dataset.secao);
  const lot = e.target.closest('[data-lot]');
  if (lot && lot.closest('#seletor-loteria')) return irPara(S.secao === 'painel' ? 'gerador' : S.secao, lot.dataset.lot);
});

$('#btn-tema').addEventListener('click', () => {
  const atual = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const novo = atual === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = novo;
  gravarStore('tema', novo);
});
{ const t = lerStore('tema', null); if (t) document.documentElement.dataset.theme = t; }

// ===================================================================== render principal
let renderToken = 0;
async function render() {
  const token = ++renderToken;
  const main = $('#conteudo');
  const cfg = cfgAtual();
  if (S.secao === 'painel') return renderPainel(main);
  if (S.secao === 'noticias') return renderNoticias(main, cfg);
  if (S.secao === 'orcamento') return renderOrcamento(main);
  if (!S.hist[S.lot]) {
    main.innerHTML = `<div class="carregando">Carregando histórico completo da ${esc(cfg.nome)}…<br><small>Na primeira vez pode levar alguns segundos.</small></div>`;
    try {
      await historico(cfg.id);
      if (token !== renderToken) return; // usuário trocou de tela/loteria enquanto carregava
    } catch (e) {
      if (token !== renderToken) return;
      main.innerHTML = `<div class="cartao"><div class="alerta">Não foi possível carregar o histórico: ${esc(e.message)}</div><p><button class="btn" onclick="location.reload()">Tentar de novo</button></p></div>`;
      return;
    }
  }
  const fn = { resultados: renderResultados, estatisticas: renderEstatisticas, gerador: renderGerador, fechamento: renderFechamento, conferidor: renderConferidor, meus: renderMeus }[S.secao];
  fn(main, cfg);
}

// ===================================================================== PAINEL
function renderPainel(main) {
  const cards = Object.values(LOTERIAS).map((l) => {
    const u = S.ultimos[l.id];
    if (!u) return `<div class="cartao card-lot" tabindex="0" role="button" style="--c:${l.cor}" data-ir="${l.id}"><h3>${l.nome}</h3><p class="fraco">carregando…</p></div>`;
    const s = u.sorteio, m = u.meta || {};
    const alvo = u.offline ? null : dataSorteio(m.dataProximoConcurso);
    const dez = l.colunasSS ? s.dezenas.map((d) => `<span class="bola p">${d}</span>`).join('') : bolas(s.dezenas, { peq: s.dezenas.length > 7 });
    return `<div class="cartao card-lot" tabindex="0" role="button" style="--c:${l.cor}" data-ir="${l.id}">
      <div class="cabeca"><h3>${l.nome}</h3>${s.acumulou ? '<span class="etiqueta acum">Acumulou</span>' : '<span class="etiqueta saiu">Teve ganhador</span>'}</div>
      <div class="fraco">Concurso ${s.concurso} · ${esc(s.data)}${u.offline ? ' · <b>dados salvos</b>' : ''}</div>
      <div class="bolas" style="margin-top:8px">${dez}</div>
      ${s.dezenas2?.length ? `<div class="bolas" style="margin-top:6px">${bolas(s.dezenas2, { peq: true })}</div>` : ''}
      ${s.trevos?.length ? `<div class="bolas" style="margin-top:6px">${bolas(s.trevos, { peq: true, trevos: true })}</div>` : ''}
      ${s.time || s.mes ? `<div class="fraco" style="margin-top:6px">${s.time ? '⚽ ' + esc(nomeExtra(s.time)) : '📅 ' + esc(s.mes)}</div>` : ''}
      <div class="premio">${brlCurto(m.valorEstimadoProximoConcurso)}</div>
      <div class="fraco">Estimativa do concurso ${m.proximoConcurso ?? '—'} · ${esc(m.dataProximoConcurso || '')}</div>
      ${alvo ? `<div class="contagem" data-alvo="${alvo.getTime()}">${contagem(alvo)}</div>` : ''}
      <div class="fraco">${l.dias} · chance máx.: 1 em ${int(Math.round(chancePremioMaximo(l)))}</div>
    </div>`;
  }).join('');

  const maiores = Object.values(LOTERIAS).map((l) => ({ l, v: S.ultimos[l.id]?.meta?.valorEstimadoProximoConcurso || 0 })).sort((a, b) => b.v - a.v);
  const top = maiores[0];
  const focado = document.activeElement?.closest?.('.card-lot')?.dataset.ir;
  main.innerHTML = `
    <div class="titulo-secao"><h1>Painel ao vivo</h1><p>Resultados oficiais da Caixa, atualizados automaticamente a cada minuto.</p></div>
    ${top?.v ? `<div class="cartao" style="--c:${top.l.cor};margin-bottom:16px;border-left:6px solid var(--c)">
      <div class="cabeca"><div><div class="fraco">Maior prêmio em jogo agora</div><h2 style="margin:0">${top.l.nome}: ${brl(top.v)}</h2></div>
      <div class="botoes"><button class="btn prim" data-ir="${top.l.id}">Gerar jogos</button>
      <a class="btn" href="https://www.loteriasonline.caixa.gov.br" target="_blank" rel="noopener">Apostar na Caixa ↗</a></div></div></div>` : ''}
    <div class="grade g3">${cards}</div>`;
  main.querySelectorAll('[data-ir]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    e.stopPropagation();
    irPara('gerador', el.dataset.ir);
  }));
  main.querySelectorAll('.card-lot').forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    irPara('gerador', el.dataset.ir);
  }));
  if (focado) main.querySelector(`.card-lot[data-ir="${focado}"]`)?.focus({ preventScroll: true });
}

setInterval(() => {
  document.querySelectorAll('[data-alvo]').forEach((el) => { el.textContent = contagem(Number(el.dataset.alvo)); });
}, 1000);

// ===================================================================== RESULTADOS
function renderResultados(main, cfg) {
  const { sorteios } = S.hist[S.lot];
  const ult = sorteios[sorteios.length - 1];
  const n = S.concursoVer ?? ult.concurso;
  const s = sorteios.find((x) => x.concurso === n) || ult;
  // o histórico embutido só traz o essencial: busca rateio, ordem e cidades sob demanda
  if (!s.fonte && !s.buscando) {
    s.buscando = true;
    obterConcurso(cfg.id, s.concurso).then((d) => {
      if (d.concurso !== s.concurso) return;
      Object.assign(s, d, d.premiacoes?.length ? {} : { premiacoes: s.premiacoes });
      const naTela = S.secao === 'resultados' && S.lot === cfg.id && (S.concursoVer ?? ult.concurso) === s.concurso;
      if (naTela) renderResultados(main, cfg);
    }).catch(() => { s.buscando = false; });
  }
  const recentes = sorteios.slice(-30).reverse();
  const dez = (x) => (cfg.colunasSS ? x.dezenas.map((d) => `<span class="bola p">${d}</span>`).join('') : bolas(x.dezenas, { peq: true }));

  main.innerHTML = `
    <div class="titulo-secao"><h1>Resultados · ${cfg.nome}</h1><p>${int(sorteios.length)} concursos no histórico</p></div>
    <div class="grade g2">
      <div class="cartao">
        <div class="cabeca">
          <h2>Concurso ${s.concurso} <span class="fraco">${esc(s.data)}</span></h2>
          <div class="botoes">
            <button class="btn peq" id="ant">◀</button>
            <input type="number" id="nconc" value="${s.concurso}" min="1" max="${ult.concurso}" style="width:100px">
            <button class="btn peq" id="prox">▶</button>
            <button class="btn peq" id="ultimo">Último</button>
          </div>
        </div>
        <div class="bolas">${cfg.colunasSS ? s.dezenas.map((d) => `<span class="bola">${d}</span>`).join('') : bolas(s.dezenas)}</div>
        ${s.ordem?.length && !cfg.colunasSS ? `<p class="fraco">Ordem do sorteio: ${s.ordem.map(pad).join(' · ')}</p>` : ''}
        ${s.dezenas2?.length ? `<p class="fraco" style="margin-bottom:4px">2º sorteio</p><div class="bolas">${bolas(s.dezenas2)}</div>` : ''}
        ${s.trevos?.length ? `<p class="fraco" style="margin-bottom:4px">Trevos</p><div class="bolas">${bolas(s.trevos, { trevos: true })}</div>` : ''}
        ${s.time ? `<p>⚽ Time do Coração: <b>${esc(nomeExtra(s.time))}</b></p>` : ''}
        ${s.mes ? `<p>📅 Mês de Sorte: <b>${esc(s.mes)}</b></p>` : ''}
        <p>${s.acumulou ? '<span class="etiqueta acum">Acumulou</span>' : '<span class="etiqueta saiu">Teve ganhador</span>'} ${s.local ? `<span class="fraco">· ${esc(s.local)}</span>` : ''}</p>
        <div class="rolagem"><table>
          <thead><tr><th>Faixa</th><th class="n">Ganhadores</th><th class="n">Prêmio</th></tr></thead>
          <tbody>${(s.premiacoes || []).map((p) => `<tr><td>${esc(p.descricao)}</td><td class="n">${int(p.ganhadores)}</td><td class="n">${brl(p.valor)}</td></tr>`).join('') || '<tr><td colspan="3" class="fraco">Sem detalhamento de prêmios (requer conexão com a Caixa).</td></tr>'}</tbody>
        </table></div>
        ${s.ganhadoresLocal?.length ? `<p class="fraco">Ganhadores do prêmio principal: ${s.ganhadoresLocal.map((g) => `${esc(g.municipio)}/${esc(g.uf)} (${g.ganhadores})`).join(', ')}</p>` : ''}
        ${s.arrecadado ? `<p class="fraco">Arrecadação: ${brl(s.arrecadado)}</p>` : ''}
      </div>
      <div class="cartao">
        <h2>Últimos 30 concursos</h2>
        <div class="rolagem"><table><thead><tr><th>Nº</th><th>Data</th><th>Dezenas</th></tr></thead><tbody>
        ${recentes.map((x) => `<tr style="cursor:pointer" data-c="${x.concurso}"><td class="num">${x.concurso}</td><td class="num">${esc(x.data)}</td><td><div class="bolas">${dez(x)}</div></td></tr>`).join('')}
        </tbody></table></div>
      </div>
    </div>`;
  const ir = (v) => { S.concursoVer = Math.min(Math.max(1, v), ult.concurso); renderResultados(main, cfg); };
  $('#ant').onclick = () => ir(s.concurso - 1);
  $('#prox').onclick = () => ir(s.concurso + 1);
  $('#ultimo').onclick = () => ir(ult.concurso);
  $('#nconc').onchange = (e) => ir(Number(e.target.value));
  main.querySelectorAll('tr[data-c]').forEach((tr) => tr.onclick = () => ir(Number(tr.dataset.c)));
}

// ===================================================================== ESTATÍSTICAS
function seletorJanela() {
  const ops = [[0, 'Todo o histórico'], [500, 'Últimos 500'], [100, 'Últimos 100'], [50, 'Últimos 50'], [20, 'Últimos 20']];
  return `<label class="campo" style="max-width:220px">Período analisado<select id="janela">${ops.map(([v, t]) => `<option value="${v}" ${S.janela === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
}

function renderEstatisticas(main, cfg) {
  const a = analise(S.lot);
  if (a.tipo === 'supersete') return renderEstatSuperSete(main, cfg, a);
  const u = a.universo;
  const fmax = Math.max(...u.map((n) => a.freq[n])), fmin = Math.min(...u.map((n) => a.freq[n]));
  const quentes = [...u].sort((x, y) => a.quente30[y] - a.quente30[x] || a.freq[y] - a.freq[x]).slice(0, 10);
  const atrasadas = [...u].sort((x, y) => a.atraso[y] - a.atraso[x]).slice(0, 10);
  const maisFreq = [...u].sort((x, y) => a.freq[y] - a.freq[x]).slice(0, 10);
  const menosFreq = [...u].sort((x, y) => a.freq[x] - a.freq[y]).slice(0, 10);
  const aleatorioOk = a.pValor > 0.05;

  main.innerHTML = `
    <div class="titulo-secao"><h1>Estatísticas · ${cfg.nome}</h1>${seletorJanela()}</div>
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi"><b>${int(a.concursos)}</b><span>concursos analisados</span></div>
      <div class="kpi"><b>${a.combinacoesPossiveis >= 1e12 ? a.combinacoesPossiveis.toLocaleString('pt-BR', { notation: 'compact', compactDisplay: 'long' }) : int(a.combinacoesPossiveis)}</b><span>combinações possíveis</span></div>
      <div class="kpi"><b>${a.esperado.toFixed(1)}</b><span>aparições esperadas por dezena</span></div>
      <div class="kpi"><b>${a.somaMedia.toFixed(0)}</b><span>soma média das dezenas</span></div>
      <div class="kpi"><b>${a.faixas.pares[0]}–${a.faixas.pares[1]}</b><span>pares mais comuns</span></div>
      <div class="kpi"><b>${a.faixas.soma[0]}–${a.faixas.soma[1]}</b><span>faixa de soma (80% dos concursos)</span></div>
    </div>
    <div class="cartao" style="margin-bottom:16px">
      <div class="cabeca"><h2>Mapa de calor do volante</h2><span class="fraco">cor = frequência · número pequeno = atraso atual</span></div>
      <div class="volante calor" style="--cols:${cfg.colunas}">
        ${u.map((n) => `<div class="cel" style="background:${corCalor(fmax === fmin ? 0.5 : (a.freq[n] - fmin) / (fmax - fmin))}" title="${pad(n)}: ${a.freq[n]}x · atraso ${a.atraso[n]} · recorde ${a.atrasoMax[n]}">${pad(n)}<small>${a.atraso[n]}</small></div>`).join('')}
      </div>
    </div>
    <div class="cartao" style="margin-bottom:16px">
      <div class="cabeca"><h2>Frequência por dezena</h2><span class="fraco">linha tracejada = valor esperado ao acaso</span></div>
      ${grafBarras(u.map((n) => ({ l: pad(n), v: a.freq[n], hl: quentes.includes(n) })), { ref: a.esperado, altura: 170 })}
    </div>
    <div class="grade g2" style="margin-bottom:16px">
      ${tabelaRank('🔥 Quentes (últimos 30)', quentes, (n) => `${a.quente30[n]}x em 30`, cfg)}
      ${tabelaRank('⏳ Mais atrasadas', atrasadas, (n) => `${a.atraso[n]} concursos (recorde ${a.atrasoMax[n]})`, cfg)}
      ${tabelaRank('📈 Mais sorteadas', maisFreq, (n) => `${a.freq[n]}x · z=${a.z[n].toFixed(2)}`, cfg)}
      ${tabelaRank('📉 Menos sorteadas', menosFreq, (n) => `${a.freq[n]}x · z=${a.z[n].toFixed(2)}`, cfg)}
    </div>
    <div class="grade g2" style="margin-bottom:16px">
      <div class="cartao"><h3>Quantidade de pares por concurso</h3>${grafHist(a.dist.pares, a.faixas.pares)}</div>
      <div class="cartao"><h3>Distribuição da soma</h3>${grafSoma(a.dist.soma, a.faixas.soma)}</div>
      <div class="cartao"><h3>Quantidade de números primos</h3>${grafHist(a.dist.primos, a.faixas.primos)}</div>
      <div class="cartao"><h3>Maior sequência consecutiva</h3>${grafHist(a.dist.seq, a.faixas.seq)}</div>
      <div class="cartao"><h3>Linhas do volante ocupadas</h3>${grafHist(a.dist.linhas, a.faixas.linhas)}</div>
      ${Object.keys(a.dist.repetidas).length ? `<div class="cartao"><h3>Dezenas repetidas do concurso anterior</h3>${grafHist(a.dist.repetidas, a.faixas.repetidas)}</div>` : ''}
    </div>
    <div class="grade g2" style="margin-bottom:16px">
      <div class="cartao"><h3>Duplas que mais saíram juntas</h3>
        <div class="rolagem"><table><tbody>${a.topPares.slice(0, 12).map((p) => `<tr><td><div class="bolas">${bolas(p.par, { peq: true })}</div></td><td class="n">${p.vezes}x</td></tr>`).join('')}</tbody></table></div>
      </div>
      <div class="cartao"><h3>Teste de aleatoriedade (qui-quadrado)</h3>
        <div class="kpis"><div class="kpi"><b>${a.qui2.toFixed(1)}</b><span>χ² com ${u.length - 1} g.l.</span></div><div class="kpi"><b>${textoP(a.pValor)}</b><span>p-valor</span></div></div>
        <p class="alerta ${aleatorioOk ? 'ok' : ''}" style="margin-top:12px">${aleatorioOk
          ? 'As frequências são compatíveis com um sorteio perfeitamente aleatório. As diferenças entre dezenas “quentes” e “frias” estão dentro do que o acaso produz — nenhuma dezena tem vantagem real.'
          : S.janela === 0
            ? `No histórico completo as frequências se afastam do esperado mais do que o acaso costuma produzir (a dezena mais distante está ${(a.maiorDesvio * 100).toFixed(1).replace('.', ',')}% fora da média). É um desvio pequeno: não torna nenhuma aposta vantajosa nem permite prever o próximo sorteio.`
            : 'O p-valor ficou abaixo de 0,05 neste recorte. Isso também acontece por acaso, principalmente em janelas curtas; não indica que o sorteio seja previsível.'}</p>
      </div>
      ${a.trevos ? `<div class="cartao"><h3>Trevos</h3><table><thead><tr><th>Trevo</th><th class="n">Vezes</th><th class="n">Atraso</th></tr></thead><tbody>${Object.keys(a.trevos.freq).map((t) => `<tr><td>${bolas([Number(t)], { trevos: true, peq: true })}</td><td class="n">${a.trevos.freq[t]}</td><td class="n">${a.trevos.atraso[t]}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${a.extras?.length ? `<div class="cartao"><h3>${cfg.extra === 'time' ? 'Times do Coração' : 'Meses de Sorte'}</h3><div class="rolagem" style="max-height:360px;overflow:auto"><table><thead><tr><th>${cfg.extra === 'time' ? 'Time' : 'Mês'}</th><th class="n">Vezes</th><th class="n">Atraso</th></tr></thead><tbody>${a.extras.map((e) => `<tr><td>${esc(e.nome)}</td><td class="n">${e.vezes}</td><td class="n">${e.atraso}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    </div>`;
  $('#janela').onchange = (e) => { S.janela = Number(e.target.value); renderEstatisticas(main, cfg); };
}

const textoP = (p) => (p < 0.001 ? '< 0,001' : p.toFixed(3).replace('.', ','));

function tabelaRank(titulo, lista, info, cfg) {
  return `<div class="cartao"><h3>${titulo}</h3><table><tbody>${lista.map((n) => `<tr><td>${bolas([n], { peq: true })}</td><td class="n">${info(n)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderEstatSuperSete(main, cfg, a) {
  main.innerHTML = `
    <div class="titulo-secao"><h1>Estatísticas · ${cfg.nome}</h1>${seletorJanela()}</div>
    <div class="cartao" style="margin-bottom:16px"><div class="cabeca"><h2>Frequência por coluna</h2><span class="fraco">cor = frequência · pequeno = atraso</span></div>
      <div class="rolagem"><table><thead><tr><th>Dígito</th>${a.colunas.map((_, i) => `<th class="n">Col ${i + 1}</th>`).join('')}</tr></thead><tbody>
      ${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<tr><td><b>${d}</b></td>${a.colunas.map((c) => {
        const vals = Object.values(c.freq); const mx = Math.max(...vals), mn = Math.min(...vals);
        return `<td class="n" style="background:${corCalor(mx === mn ? 0.5 : (c.freq[d] - mn) / (mx - mn))};color:#fff">${c.freq[d]} <small style="opacity:.8">(${c.atraso[d]})</small></td>`;
      }).join('')}</tr>`).join('')}
      </tbody></table></div></div>
    <div class="cartao"><h3>Teste de aleatoriedade</h3><p>χ² = ${a.qui2.toFixed(1)} · p-valor = ${textoP(a.pValor)} · esperado por dígito/coluna: ${a.esperado.toFixed(1)}</p>
    <p class="alerta ${a.pValor > 0.05 ? 'ok' : ''}">${a.pValor > 0.05 ? 'Distribuição compatível com sorteio aleatório.' : 'Desvio neste recorte — comum em janelas pequenas.'}</p></div>`;
  $('#janela').onchange = (e) => { S.janela = Number(e.target.value); renderEstatisticas(main, cfg); };
}

// ===================================================================== GERADOR
function volanteMarcavel(cfg, a, marcas, modo) {
  const u = a.universo;
  return `<div class="volante" style="--cols:${cfg.colunas}">${u.map((n) => {
    const m = modo === 'grupo' ? (marcas.has(n) ? 'sel' : '') : (marcas.get(n) || '');
    const estado = { fixa: ', fixa', excl: ', excluída', sel: ', no grupo' }[m] || '';
    return `<button type="button" class="cel ${m}" data-n="${n}" aria-pressed="${!!m}" aria-label="Dezena ${pad(n)}${estado}" title="${pad(n)} · ${a.freq[n]}x · atraso ${a.atraso[n]}">${pad(n)}<small>${a.atraso[n]}</small></button>`;
  }).join('')}</div>`;
}

// o volante é redesenhado a cada clique: devolve o foco para quem usa teclado
const focarDezena = (volante, n) => $(`${volante} [data-n="${n}"]`)?.focus({ preventScroll: true });

function custoJogo(cfg, jogo) {
  if (cfg.colunasSS) return custoAposta(cfg, jogo.colunas.reduce((p, c) => p * c.length, 1));
  if (cfg.trevos) return custoAposta(cfg, jogo.dezenas.length, jogo.trevos?.length || 2);
  return custoAposta(cfg, jogo.dezenas.length);
}

function renderGerador(main, cfg) {
  const a = analise(S.lot, 0);
  const prefs = lerStore(`ger:${S.lot}`, {});
  const est = prefs.estrategia || 'inteligente';
  const fixas = [...S.marcas].filter(([, v]) => v === 'fixa').map(([n]) => n);
  const excl = [...S.marcas].filter(([, v]) => v === 'excl').map(([n]) => n);
  const fixos = cfg.apostaMin === cfg.apostaMax;
  const proximo = S.ultimos[S.lot]?.meta || S.hist[S.lot].meta || {};

  main.innerHTML = `
    <div class="titulo-secao"><h1>Gerador · ${cfg.nome}</h1>
      <p>Próximo: concurso ${proximo.proximoConcurso ?? '—'} · ${esc(proximo.dataProximoConcurso || '')} · <b>${brl(proximo.valorEstimadoProximoConcurso)}</b></p></div>
    <div class="grade g2">
      <div class="cartao">
        <h2>Configuração</h2>
        <div class="campos">
          <label class="campo">Estratégia<select id="g-est">${Object.entries(ESTRATEGIAS).map(([k, v]) => `<option value="${k}" ${k === est ? 'selected' : ''}>${v.nome}</option>`).join('')}</select></label>
          <label class="campo">Quantidade de jogos<input type="number" id="g-qtd" min="1" max="200" value="${prefs.qtd || 5}"></label>
          ${cfg.colunasSS
            ? `<label class="campo">Números por coluna<select id="g-col">${[1, 2, 3].map((v) => `<option ${prefs.porColuna == v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`
            : `<label class="campo">Dezenas por jogo<input type="number" id="g-dez" min="${cfg.apostaMin}" max="${cfg.apostaMax}" value="${prefs.dezenas || cfg.apostaMin}" ${fixos ? 'disabled' : ''}></label>`}
          ${cfg.trevos ? `<label class="campo">Trevos por jogo<input type="number" id="g-trev" min="2" max="6" value="${prefs.trevos || 2}"></label>` : ''}
          ${!cfg.colunasSS ? `<label class="campo">Máx. dezenas em comum entre jogos<input type="number" id="g-comum" min="0" max="${cfg.apostaMax}" value="${prefs.maxComum ?? Math.max(1, cfg.sorteadas - 2)}"></label>` : ''}
        </div>
        <div class="descricao" id="g-desc">${esc(ESTRATEGIAS[est].desc)}</div>
        <div id="g-filtros-box" style="${['inteligente', 'equilibrado', 'aleatorio'].includes(est) || cfg.colunasSS ? 'display:none' : ''}">
          <p class="fraco" style="margin:0 0 6px">Filtros de equilíbrio (com base no histórico):</p>
          <div class="checks">${[['pares', 'Pares/ímpares'], ['soma', 'Soma'], ['primos', 'Primos'], ['seq', 'Sequências'], ['linhas', 'Linhas'], ['repetidas', 'Repetidas do último'], ['inedito', 'Inédito']].map(([k, t]) =>
            `<label><input type="checkbox" class="g-f" value="${k}" ${(prefs.filtros || ['inedito', 'pares', 'soma']).includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
        </div>
        ${!cfg.colunasSS ? `
        <p class="fraco" style="margin:14px 0 6px">Clique no volante: 1× = <b style="color:var(--ok)">fixa</b> (entra em todos os jogos) · 2× = <b style="color:var(--erro)">excluída</b> · 3× = limpa</p>
        <div id="g-vol">${volanteMarcavel(cfg, a, S.marcas)}</div>
        <p class="fraco">Fixas: ${fixas.map(pad).join(' ') || '—'} · Excluídas: ${excl.map(pad).join(' ') || '—'} <button class="btn peq" id="g-limpar">Limpar</button></p>` : ''}
        ${!cfg.colunasSS ? `<label class="checks" style="margin-top:12px"><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="g-cob" ${prefs.cobertura !== false ? 'checked' : ''}>
          🎯 <b>Otimizar cobertura</b> — aumenta a chance de o conjunto ganhar algum prêmio (a partir de 2 jogos)</span></label>` : ''}
        <div class="botoes" style="margin-top:12px">
          <button class="btn prim" id="g-gerar">⚡ Gerar jogos</button>
          <span class="fraco" id="g-custo"></span>
        </div>
      </div>
      <div class="cartao">
        <div class="cabeca"><h2>Jogos gerados</h2>
          <div class="botoes" id="g-acoes" style="${S.gerados.length ? '' : 'display:none'}">
            <button class="btn peq" id="g-salvar">💾 Salvar</button>
            <button class="btn peq" id="g-copiar">📋 Copiar</button>
            <button class="btn peq" id="g-csv">⬇ CSV</button>
            <button class="btn peq" id="g-bt">🧪 Backtest</button>
            <button class="btn peq" onclick="window.print()">🖨</button>
          </div></div>
        ${S.gerados.length ? textoCobertura(S.coberturaInfo) : ''}
        <div id="g-lista">${S.gerados.length ? listaJogos(cfg, S.gerados) : '<p class="fraco">Configure ao lado e clique em “Gerar jogos”.</p>'}</div>
        <div id="g-bt-res"></div>
        <div class="alerta" style="margin-top:14px">Para apostar, registre os jogos no app/site oficial
          <a href="https://www.loteriasonline.caixa.gov.br" target="_blank" rel="noopener">Loterias Online da Caixa ↗</a> ou numa lotérica.
          A Caixa não oferece API pública para registrar apostas.</div>
      </div>
    </div>`;

  const salvarPrefs = () => {
    const p = {
      estrategia: $('#g-est').value, qtd: Number($('#g-qtd').value),
      dezenas: $('#g-dez') ? Number($('#g-dez').value) : undefined,
      trevos: $('#g-trev') ? Number($('#g-trev').value) : undefined,
      porColuna: $('#g-col') ? Number($('#g-col').value) : undefined,
      maxComum: $('#g-comum') ? Number($('#g-comum').value) : undefined,
      filtros: [...document.querySelectorAll('.g-f:checked')].map((x) => x.value),
      cobertura: $('#g-cob') ? $('#g-cob').checked : undefined,
    };
    gravarStore(`ger:${S.lot}`, p);
    return p;
  };
  const atualizaCusto = () => {
    const p = salvarPrefs();
    let unit;
    if (cfg.colunasSS) unit = custoAposta(cfg, Math.pow(p.porColuna || 1, 7));
    else if (cfg.trevos) unit = custoAposta(cfg, p.dezenas || cfg.apostaMin, p.trevos || 2);
    else unit = custoAposta(cfg, p.dezenas || cfg.apostaMin);
    $('#g-custo').textContent = `${brl(unit)} por jogo · total ${brl(unit * (p.qtd || 1))}`;
  };
  main.querySelectorAll('input,select').forEach((el) => el.addEventListener('change', atualizaCusto));
  $('#g-est').addEventListener('change', (e) => {
    $('#g-desc').textContent = ESTRATEGIAS[e.target.value].desc;
    $('#g-filtros-box').style.display = ['inteligente', 'equilibrado', 'aleatorio'].includes(e.target.value) || cfg.colunasSS ? 'none' : '';
  });
  atualizaCusto();

  $('#g-vol')?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-n]');
    if (!c) return;
    const n = Number(c.dataset.n);
    const atual = S.marcas.get(n);
    if (!atual) S.marcas.set(n, 'fixa'); else if (atual === 'fixa') S.marcas.set(n, 'excl'); else S.marcas.delete(n);
    renderGerador(main, cfg);
    focarDezena('#g-vol', n);
  });
  $('#g-limpar')?.addEventListener('click', () => { S.marcas.clear(); renderGerador(main, cfg); });

  $('#g-gerar').onclick = () => {
    const p = salvarPrefs();
    const qtd = Math.min(Math.max(p.qtd || 1, 1), 200);
    const t0 = performance.now();
    const { jogos } = gerarJogos(cfg, a, {
      qtd, estrategia: p.estrategia, dezenas: p.dezenas, trevos: p.trevos, porColuna: p.porColuna,
      fixas, excluidas: excl, filtros: new Set(p.filtros), maxComum: p.maxComum,
    });
    jogos.forEach((j) => { j.custo = custoJogo(cfg, j); });
    S.coberturaInfo = null;
    let finais = jogos;
    if ($('#g-cob')?.checked && coberturaElegivel(cfg, jogos)) {
      const r = aplicarCobertura(cfg, a, jogos, { fixas, excluidas: excl, estrategia: p.estrategia, filtros: p.filtros });
      finais = r.jogos; S.coberturaInfo = r.info;
    }
    S.gerados = finais;
    renderGerador(main, cfg);
    toast(`${finais.length} jogo(s) gerado(s) em ${Math.round(performance.now() - t0)} ms`);
  };
  ligarAcoesJogos(cfg, () => S.gerados, '#g-bt-res');
}

// ----------------------------------------------------------- otimização de cobertura
const FILTROS_TODOS = ['pares', 'soma', 'primos', 'seq', 'linhas', 'repetidas', 'inedito'];

/** A otimização só faz diferença mensurável quando cada jogo tem pelo menos ~1% de chance de prêmio. */
function coberturaElegivel(cfg, jogos) {
  if (cfg.colunasSS || jogos.length < 2) return false;
  const n = jogos[0].dezenas.length;
  if (!jogos.every((j) => j.dezenas.length === n)) return false;
  return probAposta(cfg, n).algum >= 0.01;
}

function aplicarCobertura(cfg, a, jogos, { fixas = [], excluidas = [], estrategia = 'inteligente', filtros = null, tempoMs = 1200 } = {}) {
  if (!coberturaElegivel(cfg, jogos)) return { jogos, info: null };
  const usados = estrategia === 'aleatorio' ? new Set() : ['inteligente', 'equilibrado'].includes(estrategia) ? new Set(FILTROS_TODOS) : new Set(filtros || ['inedito']);
  const aceitar = (d) => avaliarFiltros(cfg, a, d).resultados.every((r) => !usados.has(r.id) || r.ok);
  const r = otimizarCobertura(cfg, jogos, { fixas, excluidas, aceitar, tempoMs });
  if (!r.aplicado) return { jogos, info: r.antes != null ? { antes: r.antes, depois: r.antes } : null };
  const novos = jogos.map((j, i) => {
    const d = r.jogos[i];
    return { ...j, dezenas: d, filtros: avaliarFiltros(cfg, a, d), popularidade: popularidade(cfg, d, a.ultimo), custo: custoJogo(cfg, { ...j, dezenas: d }) };
  });
  const aleatorio = 1 - (1 - probAposta(cfg, jogos[0].dezenas.length).algum) ** jogos.length;
  return { jogos: novos, info: { antes: r.antes, depois: r.depois, aleatorio, extra: cfg.extra } };
}

function textoCobertura(info) {
  if (!info) return '';
  const pct = (x) => `${(x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const ganho = info.antes > 0 ? ((info.depois / info.antes - 1) * 100) : 0;
  return `<p class="alerta ok" style="margin:8px 0">🎯 <b>Cobertura otimizada:</b> chance de o conjunto ganhar algum prêmio passou de
    <b>${pct(info.antes)}</b> para <b>${pct(info.depois)}</b>${ganho > 0.05 ? ` (<b>+${ganho.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</b>)` : ' (os jogos já estavam bem distribuídos)'}.
    ${info.aleatorio ? `A mesma quantidade de jogos feitos ao acaso teria ${pct(info.aleatorio)}.` : ''}
    <small class="fraco">Medido em 20 mil concursos simulados novos${info.extra ? `, sem contar o ${info.extra === 'time' ? 'Time do Coração' : 'Mês da Sorte'}` : ''}.</small></p>`;
}

function listaJogos(cfg, jogos, sorteio) {
  const total = jogos.reduce((s, j) => s + (j.custo || custoJogo(cfg, j)), 0);
  return jogos.map((j, i) => {
    const okF = j.filtros?.resultados?.filter((r) => r.ok).length ?? 0;
    const totF = j.filtros?.resultados?.length ?? 0;
    const r = sorteio ? conferirJogo(cfg, j, sorteio) : null;
    return `<div class="jogo"><span class="idx">${i + 1}</span>${bolasJogo(cfg, j, sorteio)}
      <div class="meta">
        ${r ? `<span class="selo ${r.premiado ? 'ok' : ''}"><b>${resumoAcertos(cfg, r)}${r.premiado ? ' · premiado' : ''}</b></span>` : ''}
        ${totF ? `<span class="selo ${okF === totF ? 'ok' : 'ruim'}" title="${esc(j.filtros.resultados.map((r) => `${r.ok ? '✔' : '✘'} ${r.nome}: ${r.valor} (alvo ${r.alvo})`).join('\n'))}">filtros ${okF}/${totF}</span>` : ''}
        ${!cfg.colunasSS ? `<span class="selo" title="Quanto maior, mais gente costuma jogar padrões parecidos (risco de dividir prêmio)">popularidade ${j.popularidade ?? popularidade(cfg, j.dezenas)}</span>` : ''}
        <span class="selo">${brl(j.custo || custoJogo(cfg, j))}</span>
      </div></div>`;
  }).join('') + `<p class="fraco" style="text-align:right">Total: <b>${brl(total)}</b> · ${jogos.length} jogo(s)</p>`;
}

function textoJogos(cfg, jogos) {
  return jogos.map((j) => {
    if (cfg.colunasSS) return j.colunas.map((c) => c.join('/')).join(' | ');
    let t = j.dezenas.map(pad).join(' ');
    if (j.trevos) t += ` + trevos ${j.trevos.join(' ')}`;
    if (j.extra) t += ` + ${j.extra}`;
    return t;
  }).join('\n');
}

function baixar(nome, conteudo, tipo = 'text/csv') {
  const b = new Blob(['﻿' + conteudo], { type: `${tipo};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function ligarAcoesJogos(cfg, obter, alvoBt) {
  $('#g-salvar')?.addEventListener('click', () => {
    const jogos = obter();
    const salvos = lerStore(`meus:${S.lot}`, []);
    const prox = (S.ultimos[S.lot]?.meta || S.hist[S.lot].meta || {}).proximoConcurso || null;
    jogos.forEach((j) => salvos.push({ ...j, filtros: undefined, criado: Date.now(), concurso: prox }));
    gravarStore(`meus:${S.lot}`, salvos);
    toast(`${jogos.length} jogo(s) salvos em “Meus jogos”`);
  });
  $('#g-copiar')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(textoJogos(cfg, obter())); toast('Copiado!'); } catch { toast('Não foi possível copiar'); }
  });
  $('#g-csv')?.addEventListener('click', () => {
    const linhas = obter().map((j, i) => [i + 1, cfg.colunasSS ? j.colunas.map((c) => c.join('/')).join(';') : j.dezenas.map(pad).join(';'), (j.trevos || []).join(' '), j.extra || '', (j.custo || 0).toFixed(2).replace('.', ',')].join(','));
    baixar(`${cfg.id}-jogos.csv`, `jogo,dezenas,trevos,extra,custo\n${linhas.join('\n')}`);
  });
  $('#g-bt')?.addEventListener('click', () => {
    const jogos = obter();
    const sorteios = S.hist[S.lot].sorteios;
    const bt = backtest(cfg, jogos, sorteios);
    const simples = !cfg.colunasSS && !cfg.trevos && jogos.every((j) => j.dezenas.length === jogos[0].dezenas.length);
    const base = simples ? baselineAleatorio(cfg, analise(S.lot, 0), sorteios, jogos.length, jogos[0].dezenas.length) : null;
    $(alvoBt).innerHTML = `<div class="cartao" style="margin-top:14px;background:var(--painel2)">
      <h3>🧪 Backtest: estes jogos em todos os ${int(bt.concursos)} concursos</h3>
      <div class="rolagem"><table><thead><tr><th>Faixa</th><th class="n">Seus jogos</th>${base ? '<th class="n">Jogos aleatórios (média)</th>' : ''}<th class="n">Prêmio mediano</th></tr></thead><tbody>
      ${bt.linhas.map((l) => `<tr><td>${l.rotulo}</td><td class="n">${int(l.vezes)}</td>${base ? `<td class="n">${l.acertos == null ? '—' : (base[l.acertos] ?? 0).toFixed(1)}</td>` : ''}<td class="n">${l.mediana ? brl(l.mediana) : '—'}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="fraco">Custo hipotético: <b>${brl(bt.custoTotal)}</b> · retorno estimado (medianas): <b>${brl(bt.premiosEstimados)}</b></p>
      ${bt.melhores.length ? `<p class="fraco">Melhores resultados: ${bt.melhores.slice(0, 10).map((m) => `jogo ${m.jogo} fez ${m.acertos} no concurso ${m.concurso}`).join(' · ')}</p>` : ''}
      <p class="alerta">Compare as colunas: o desempenho histórico de qualquer estratégia fica estatisticamente igual ao de jogos aleatórios. O passado não prevê o próximo sorteio.</p></div>`;
  });
}

// ===================================================================== FECHAMENTO
function renderFechamento(main, cfg) {
  if (cfg.colunasSS || cfg.id === 'lotomania' || cfg.apostaMin !== cfg.sorteadas) {
    main.innerHTML = `<div class="titulo-secao"><h1>Fechamento · ${cfg.nome}</h1></div><div class="cartao"><p>O fechamento com garantia está disponível para Mega-Sena, Lotofácil, Quina, Dupla Sena, Dia de Sorte e +Milionária.</p></div>`;
    return;
  }
  const a = analise(S.lot, 0);
  const k = cfg.sorteadas;
  const g = S.grupo.size;
  const prefs = lerStore(`fech:${S.lot}`, {});
  const garantiaPadrao = prefs.garantia || cfg.faixas[cfg.faixas.length - 1];
  main.innerHTML = `
    <div class="titulo-secao"><h1>Fechamento (desdobramento) · ${cfg.nome}</h1><p>Escolha um grupo maior de dezenas e o sistema monta o menor conjunto de jogos com garantia.</p></div>
    <div class="grade g2">
      <div class="cartao">
        <h2>1. Escolha o grupo (${g} dezenas)</h2>
        <div id="f-vol">${volanteMarcavel(cfg, a, S.grupo, 'grupo')}</div>
        <div class="botoes" style="margin-top:10px">
          <button class="btn peq" id="f-auto">Sugerir grupo (${k + 4} dezenas)</button>
          <button class="btn peq" id="f-limpar">Limpar</button>
        </div>
        <h2 style="margin-top:16px">2. Garantia</h2>
        <div class="campos">
          <label class="campo">Garantir pelo menos<select id="f-gar">${cfg.faixas.filter((f) => f < k && f >= 2).concat([k]).sort((x, y) => x - y).map((f) => `<option value="${f}" ${f == garantiaPadrao ? 'selected' : ''}>${f} acertos</option>`).join('')}</select></label>
          <label class="campo">Limite de jogos<input type="number" id="f-lim" value="${prefs.limite || 200}" min="1" max="2000"></label>
        </div>
        <p class="descricao">Se pelo menos <b id="f-gtxt">${garantiaPadrao}</b> das dezenas sorteadas estiverem no seu grupo, ao menos um dos jogos terá ${garantiaPadrao}+ acertos.
          Jogar todas as combinações do grupo custaria <b>${g >= k ? brl(comb(g, k) * cfg.precoBase) : '—'}</b> (${g >= k ? int(comb(g, k)) : 0} jogos).</p>
        <button class="btn prim" id="f-gerar" ${g <= k ? 'disabled' : ''}>Montar fechamento</button>
        ${g > 0 && g <= k ? '<p class="fraco">Selecione mais dezenas que o tamanho do jogo.</p>' : ''}
      </div>
      <div class="cartao">
        <div class="cabeca"><h2>Jogos do fechamento</h2>
          <div class="botoes" id="g-acoes" style="${S.fechados?.length ? '' : 'display:none'}">
            <button class="btn peq" id="g-salvar">💾 Salvar</button><button class="btn peq" id="g-copiar">📋 Copiar</button>
            <button class="btn peq" id="g-csv">⬇ CSV</button><button class="btn peq" id="g-bt">🧪 Backtest</button></div></div>
        <div id="f-info"></div>
        <div>${S.fechados?.length && S.fechados.lot === S.lot ? listaJogos(cfg, S.fechados) : '<p class="fraco">Monte o grupo e clique em “Montar fechamento”.</p>'}</div>
        <div id="f-bt"></div>
      </div>
    </div>`;
  $('#f-vol').addEventListener('click', (e) => {
    const c = e.target.closest('[data-n]'); if (!c) return;
    const n = Number(c.dataset.n);
    if (S.grupo.has(n)) S.grupo.delete(n); else if (S.grupo.size < Math.min(30, cfg.max - cfg.min + 1)) S.grupo.add(n); else toast('Máximo de 30 dezenas no grupo');
    renderFechamento(main, cfg);
    focarDezena('#f-vol', n);
  });
  $('#f-limpar').onclick = () => { S.grupo.clear(); renderFechamento(main, cfg); };
  $('#f-auto').onclick = () => {
    const { jogos } = gerarJogos(cfg, a, { qtd: 1, estrategia: 'inteligente', dezenas: Math.min(k + 4, cfg.max) });
    const extra = jogos[0]?.dezenas || [];
    S.grupo = new Set(extra.length === k + 4 ? extra : a.universo.slice(0, k + 4));
    renderFechamento(main, cfg);
  };
  $('#f-gar').onchange = (e) => { $('#f-gtxt').textContent = e.target.value; gravarStore(`fech:${S.lot}`, { ...prefs, garantia: Number(e.target.value) }); };
  $('#f-gerar').onclick = () => {
    const garantia = Number($('#f-gar').value), limite = Number($('#f-lim').value) || 200;
    gravarStore(`fech:${S.lot}`, { garantia, limite });
    try {
      const t0 = performance.now();
      const r = fechamento([...S.grupo], k, garantia, limite);
      const jogos = r.jogos.map((d) => {
        const j = { dezenas: d, filtros: avaliarFiltros(cfg, a, d), popularidade: popularidade(cfg, d, a.ultimo) };
        if (cfg.trevos) j.trevos = [1, 2];
        j.custo = custoJogo(cfg, j);
        return j;
      });
      S.fechados = jogos; S.fechados.lot = S.lot;
      renderFechamento(main, cfg);
      $('#f-info').innerHTML = `<p class="${r.completo ? 'alerta ok' : 'alerta'}">${jogos.length} jogos · cobertura ${(r.cobertura * 100).toFixed(1)}% ${r.completo ? '— garantia completa ✔' : '— limite de jogos atingido; aumente o limite para garantia total'} · ${Math.round(performance.now() - t0)} ms · economia de ${(100 - (jogos.length / comb(S.grupo.size, k)) * 100).toFixed(1)}% vs. jogar todas as combinações</p>`;
    } catch (e) { toast(e.message); }
  };
  ligarAcoesJogos(cfg, () => S.fechados || [], '#f-bt');
}

// ===================================================================== CONFERIDOR
function avisoIgnoradas(ignoradas) {
  if (!ignoradas.length) return '';
  return `<p class="alerta">${ignoradas.length} linha(s) ignorada(s) por não formarem um jogo válido: ${ignoradas.slice(0, 3).map((l) => `“${esc(l.slice(0, 40))}”`).join(', ')}</p>`;
}

function renderConferidor(main, cfg) {
  const { sorteios } = S.hist[S.lot];
  const ult = sorteios[sorteios.length - 1];
  const n = S.conferirConcurso ?? ult.concurso;
  const s = sorteios.find((x) => x.concurso === n) || ult;
  const txt = lerStore(`conf:${S.lot}`, '');
  main.innerHTML = `
    <div class="titulo-secao"><h1>Conferidor · ${cfg.nome}</h1><p>Cole seus jogos (um por linha) e confira contra qualquer concurso.</p></div>
    <div class="grade g2">
      <div class="cartao">
        <label class="campo">Concurso<input type="number" id="c-n" value="${s.concurso}" min="1" max="${ult.concurso}"></label>
        <div style="margin:10px 0" class="bolas">${cfg.colunasSS ? s.dezenas.map((d) => `<span class="bola">${d}</span>`).join('') : bolas(s.dezenas)}${s.trevos ? bolas(s.trevos, { trevos: true }) : ''}</div>
        ${s.dezenas2 ? `<div class="bolas" style="margin-bottom:10px">${bolas(s.dezenas2)}</div>` : ''}
        ${s.time || s.mes ? `<p>${s.time ? '⚽ ' + esc(nomeExtra(s.time)) : '📅 ' + esc(s.mes)}</p>` : ''}
        <label class="campo">Seus jogos<textarea id="c-txt" placeholder="${cfg.colunasSS ? 'Ex.: 1 2 3 4 5 6 7  ou  1/2 | 3 | 4 | 5 | 6 | 7 | 8' : cfg.trevos ? 'Ex.: 05 12 23 34 41 50 + trevos 2 5' : 'Ex.: ' + Array.from({ length: cfg.sorteadas }, (_, i) => pad(cfg.min + i * 3)).join(' ') + (cfg.extra === 'mes' ? ' + Março' : cfg.extra === 'time' ? ' + PALMEIRAS/SP' : '')}">${esc(txt)}</textarea></label>
        <div class="botoes" style="margin-top:10px">
          <button class="btn prim" id="c-ok">Conferir</button>
          <button class="btn" id="c-todos">Conferir em todo o histórico</button>
          <button class="btn" id="c-meus">Carregar “Meus jogos”</button>
        </div>
      </div>
      <div class="cartao"><h2>Resultado</h2><div id="c-res"><p class="fraco">Aguardando jogos.</p></div></div>
    </div>`;
  const conferir = () => {
    gravarStore(`conf:${S.lot}`, $('#c-txt').value);
    const { jogos, ignoradas } = parseJogos(cfg, $('#c-txt').value);
    if (!jogos.length) { $('#c-res').innerHTML = `${avisoIgnoradas(ignoradas)}<p class="alerta">Nenhum jogo válido encontrado.</p>`; return; }
    jogos.forEach((j) => { j.custo = custoJogo(cfg, j); j.popularidade = cfg.colunasSS ? 0 : popularidade(cfg, j.dezenas); });
    const premiados = jogos.filter((j) => conferirJogo(cfg, j, s).premiado);
    $('#c-res').innerHTML = `${premiados.length ? `<p class="alerta ok">🎉 ${premiados.length} jogo(s) em faixa de premiação!</p>` : ''}${avisoIgnoradas(ignoradas)}${listaJogos(cfg, jogos, s)}`;
  };
  $('#c-ok').onclick = conferir;
  $('#c-n').onchange = (e) => { S.conferirConcurso = Number(e.target.value); gravarStore(`conf:${S.lot}`, $('#c-txt').value); renderConferidor(main, cfg); };
  $('#c-meus').onclick = () => {
    const meus = lerStore(`meus:${S.lot}`, []);
    $('#c-txt').value = textoJogos(cfg, meus);
    conferir();
  };
  $('#c-todos').onclick = () => {
    const { jogos, ignoradas } = parseJogos(cfg, $('#c-txt').value);
    if (!jogos.length) return toast('Nenhum jogo válido');
    jogos.forEach((j) => { j.custo = custoJogo(cfg, j); });
    const bt = backtest(cfg, jogos, sorteios);
    $('#c-res').innerHTML = `${avisoIgnoradas(ignoradas)}<h3>Seus jogos em ${int(bt.concursos)} concursos</h3><div class="rolagem"><table><tbody>${bt.linhas.map((l) => `<tr><td>${l.rotulo}</td><td class="n">${int(l.vezes)} vez(es)</td></tr>`).join('')}</tbody></table></div>
      ${bt.melhores.length ? `<p class="fraco">Destaques: ${bt.melhores.slice(0, 15).map((m) => `jogo ${m.jogo} → ${m.acertos} no ${m.concurso}`).join(' · ')}</p>` : '<p class="fraco">Nenhum acerto nas faixas principais.</p>'}`;
  };
  if (txt) conferir();
}

// ===================================================================== MEUS JOGOS
function renderMeus(main, cfg) {
  const meus = lerStore(`meus:${S.lot}`, []);
  const { sorteios } = S.hist[S.lot];
  const ult = sorteios[sorteios.length - 1];
  main.innerHTML = `
    <div class="titulo-secao"><h1>Meus jogos · ${cfg.nome}</h1><p>Salvos neste navegador · conferidos automaticamente com o último resultado (concurso ${ult.concurso}).</p></div>
    <div class="cartao">
      <div class="cabeca"><h2>${meus.length} jogo(s)</h2>
        <div class="botoes">${meus.length ? `<button class="btn peq" id="m-copiar">📋 Copiar</button><button class="btn peq" id="m-csv">⬇ CSV</button><button class="btn peq" id="m-apagar">🗑 Apagar todos</button>` : ''}
        <a class="btn peq prim" href="https://www.loteriasonline.caixa.gov.br" target="_blank" rel="noopener">Apostar na Caixa ↗</a></div></div>
      <div class="botoes noprint" style="margin-bottom:8px">
        <button class="btn peq" id="m-backup">💾 Fazer backup</button>
        <button class="btn peq" id="m-restaurar">📂 Restaurar backup</button>
        <input type="file" id="m-arquivo" accept=".json,application/json" hidden>
        <span class="fraco">O backup inclui os jogos de todas as loterias.</span>
      </div>
      ${meus.length ? meus.map((j, i) => {
        const alvo = j.concurso ? sorteios.find((s) => s.concurso === j.concurso) : null;
        const s = alvo || ult;
        const r = conferirJogo(cfg, j, s);
        return `<div class="jogo"><span class="idx">${i + 1}</span>${bolasJogo(cfg, j, s)}
          <div class="meta"><span class="selo">${j.concurso ? `p/ concurso ${j.concurso}` : ''}${alvo ? '' : ' (aguardando)'}</span>
          <span class="selo ${r.premiado && alvo ? 'ok' : ''}">${resumoAcertos(cfg, r)} no ${s.concurso}${r.premiado && alvo ? ' · premiado 🎉' : ''}</span>
          <button class="btn peq" data-del="${i}">✕</button></div></div>`;
      }).join('') : '<p class="fraco">Nenhum jogo salvo ainda. Gere jogos no Gerador ou Fechamento e clique em “Salvar”.</p>'}
    </div>`;
  main.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { meus.splice(Number(b.dataset.del), 1); gravarStore(`meus:${S.lot}`, meus); renderMeus(main, cfg); });
  $('#m-backup').onclick = () => {
    const b = montarBackup((lot) => lerStore(`meus:${lot}`, []));
    if (!Object.keys(b.jogos).length) return toast('Nenhum jogo salvo para guardar');
    baixar(`loterias-pro-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b), 'application/json');
  };
  $('#m-restaurar').onclick = () => $('#m-arquivo').click();
  $('#m-arquivo').onchange = async (e) => {
    const arquivo = e.target.files[0];
    if (!arquivo) return;
    try {
      let total = 0;
      for (const [lot, jogos] of Object.entries(lerBackup(await arquivo.text()))) {
        const r = juntar(lerStore(`meus:${lot}`, []), jogos);
        gravarStore(`meus:${lot}`, r.lista);
        total += r.adicionados;
      }
      toast(total ? `${total} jogo(s) restaurados` : 'Nenhum jogo novo no arquivo');
      renderMeus(main, cfg);
    } catch (err) { toast(err.message); }
  };
  $('#m-apagar')?.addEventListener('click', () => { if (confirm('Apagar todos os jogos salvos desta modalidade?')) { gravarStore(`meus:${S.lot}`, []); renderMeus(main, cfg); } });
  $('#m-copiar')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(textoJogos(cfg, meus)); toast('Copiado!'); } catch { toast('Não foi possível copiar'); } });
  $('#m-csv')?.addEventListener('click', () => baixar(`${cfg.id}-meus-jogos.csv`, `jogo,dezenas,concurso\n${meus.map((j, i) => `${i + 1},${cfg.colunasSS ? j.colunas.map((c) => c.join('/')).join(';') : j.dezenas.map(pad).join(';')},${j.concurso || ''}`).join('\n')}`));
}

// ===================================================================== ORÇAMENTO
const chanceTxt = (p) => (p <= 0 ? '—' : p >= 0.01 ? `${(p * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : `1 em ${int(Math.round(1 / p))}`);

/** Reaproveita o troco: mesmo dividido igualmente, sobras somadas podem pagar mais apostas. */
function redistribuirTroco(total, lots, valores, objetivo) {
  const usado = {};
  lots.forEach((l) => { usado[l] = planos(LOTERIAS[l], valores[l] || 0, objetivo)[0]?.custo || 0; });
  let sobra = total - lots.reduce((s, l) => s + usado[l], 0);
  const preco = (l) => custoAposta(LOTERIAS[l], LOTERIAS[l].colunasSS ? 1 : LOTERIAS[l].apostaMin);
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const l of lots) {
      if (preco(l) <= sobra + 1e-9) { usado[l] += preco(l); sobra -= preco(l); mudou = true; }
    }
  }
  return usado;
}

function salvarEmMeus(lot, jogos) {
  const salvos = lerStore(`meus:${lot}`, []);
  const prox = (S.ultimos[lot]?.meta || S.hist[lot]?.meta || {}).proximoConcurso || null;
  jogos.forEach((j) => salvos.push({ ...j, filtros: undefined, criado: Date.now(), concurso: prox }));
  gravarStore(`meus:${lot}`, salvos);
}

function gerarParaPlano(lot, plano, estrategia) {
  const cfg = LOTERIAS[lot];
  const a = analise(lot, 0);
  const base = { estrategia, trevos: 2, porColuna: 1, maxComum: Math.max(1, cfg.sorteadas - 2) };
  let jogos = gerarJogos(cfg, a, { ...base, qtd: plano.g, dezenas: plano.n }).jogos;
  if (plano.s) jogos = jogos.concat(gerarJogos(cfg, a, { ...base, qtd: plano.s, dezenas: cfg.apostaMin }).jogos);
  jogos.forEach((j) => { j.custo = custoJogo(cfg, j); });
  const r = aplicarCobertura(cfg, a, jogos, { estrategia, tempoMs: 900 });
  r.jogos.cobertura = r.info;
  return r.jogos;
}

function renderOrcamento(main) {
  const p = lerStore('orc', { valor: 40, lots: [S.lot], objetivo: 'algum', estrategia: 'inteligente', valores: {} });
  if (!p.lots.length) p.lots = [S.lot];
  const somaValores = () => p.lots.reduce((s, l) => s + (Number(p.valores[l]) || 0), 0);
  if (Math.abs(somaValores() - p.valor) > 0.009 || p.lots.some((l) => p.valores[l] == null)) { p.valores = dividirIgual(p.valor, p.lots); p.manual = false; }

  main.innerHTML = `
    <div class="titulo-secao"><h1>💰 Apostar por orçamento</h1><p>Diga quanto quer gastar e em quais loterias: o sistema escolhe o melhor formato e gera os jogos.</p></div>
    <div class="cartao" style="margin-bottom:16px">
      <div class="campos">
        <label class="campo">Quanto quer gastar (R$)<input type="number" id="o-valor" min="1" step="0.5" value="${p.valor}" style="font-size:20px;font-weight:700"></label>
        <label class="campo">Objetivo<select id="o-obj">
          <option value="algum" ${p.objetivo === 'algum' ? 'selected' : ''}>Maior chance de ganhar algum prêmio</option>
          <option value="max" ${p.objetivo === 'max' ? 'selected' : ''}>Maior chance do prêmio máximo</option></select></label>
        <label class="campo">Estratégia dos palpites<select id="o-est">${Object.entries(ESTRATEGIAS).map(([k, v]) => `<option value="${k}" ${k === p.estrategia ? 'selected' : ''}>${v.nome}</option>`).join('')}</select></label>
      </div>
      <p class="fraco" style="margin:14px 0 6px">Loterias (clique para escolher uma ou várias):</p>
      <div class="seletor" style="padding:0;flex-wrap:wrap" id="o-lots">${Object.values(LOTERIAS).map((l) =>
        `<button data-olot="${l.id}" class="${p.lots.includes(l.id) ? 'ativo' : ''}" style="--c:${l.cor}"><i></i>${l.nome} <small style="opacity:.75">${brl(custoAposta(l, l.colunasSS ? 1 : l.apostaMin))}</small></button>`).join('')}</div>
      ${p.lots.length > 1 ? `
      <p class="fraco" style="margin:14px 0 6px">Quanto vai para cada uma <button class="btn peq" id="o-igual">Dividir igualmente</button></p>
      <div class="campos">${p.lots.map((l) => `<label class="campo">${LOTERIAS[l].nome}<input type="number" class="o-parte" data-l="${l}" min="0" step="0.5" value="${p.valores[l]}"></label>`).join('')}</div>
      <p class="fraco" id="o-soma"></p>` : ''}
      <div class="botoes" style="margin-top:14px"><button class="btn prim" id="o-montar">⚡ Montar minhas apostas</button></div>
    </div>
    <div id="o-res">${S.orcRes ? '' : '<p class="fraco">Defina o valor e as loterias e clique em “Montar minhas apostas”.</p>'}</div>`;

  const salvar = () => gravarStore('orc', p);
  const atualizaSoma = () => {
    const el = $('#o-soma'); if (!el) return;
    const s = somaValores();
    el.innerHTML = Math.abs(s - p.valor) > 0.009
      ? `<span style="color:var(--erro)">A soma das partes (${brl(s)}) é diferente do total (${brl(p.valor)}).</span>`
      : `Soma: ${brl(s)} ✔`;
  };
  atualizaSoma();

  $('#o-valor').onchange = (e) => { p.valor = Math.max(0, Number(e.target.value) || 0); p.valores = dividirIgual(p.valor, p.lots); p.manual = false; salvar(); renderOrcamento(main); };
  $('#o-obj').onchange = (e) => { p.objetivo = e.target.value; salvar(); };
  $('#o-est').onchange = (e) => { p.estrategia = e.target.value; salvar(); };
  $('#o-lots').onclick = (e) => {
    const b = e.target.closest('[data-olot]'); if (!b) return;
    const l = b.dataset.olot;
    p.lots = p.lots.includes(l) ? p.lots.filter((x) => x !== l) : [...p.lots, l];
    if (!p.lots.length) p.lots = [l];
    p.valores = dividirIgual(p.valor, p.lots); p.manual = false;
    salvar(); renderOrcamento(main);
  };
  $('#o-igual')?.addEventListener('click', () => { p.valores = dividirIgual(p.valor, p.lots); p.manual = false; salvar(); renderOrcamento(main); });
  main.querySelectorAll('.o-parte').forEach((inp) => inp.addEventListener('input', () => { p.valores[inp.dataset.l] = Number(inp.value) || 0; p.manual = true; salvar(); atualizaSoma(); }));

  $('#o-montar').onclick = async () => {
    if (p.lots.length === 1) p.valores = { [p.lots[0]]: p.valor };
    if (Math.abs(somaValores() - p.valor) > 0.009) return toast('Ajuste as partes para somar o total');
    $('#o-res').innerHTML = '<div class="carregando">Analisando o histórico e montando as apostas…</div>';
    try {
      await Promise.all(p.lots.map((l) => historico(l)));
    } catch (e) { $('#o-res').innerHTML = `<p class="alerta">Erro ao carregar dados: ${esc(e.message)}</p>`; return; }
    const valores = p.lots.length > 1 && !p.manual ? redistribuirTroco(p.valor, p.lots, p.valores, p.objetivo) : p.valores;
    S.orcRes = { objetivo: p.objetivo, estrategia: p.estrategia, total: p.valor, itens: p.lots.map((l) => {
      const v = Number(valores[l]) || 0;
      const ps = planos(LOTERIAS[l], v, p.objetivo);
      return { lot: l, orcamento: v, planos: ps, idx: 0, jogos: ps.length ? gerarParaPlano(l, ps[0], p.estrategia) : [] };
    }) };
    renderOrcResultado();
  };
  if (S.orcRes) renderOrcResultado();
}

function renderOrcResultado() {
  const R = S.orcRes;
  const box = $('#o-res'); if (!box || !R) return;
  const validos = R.itens.filter((it) => it.planos.length);
  const gasto = validos.reduce((s, it) => s + it.planos[it.idx].custo, 0);
  const orc = R.total ?? R.itens.reduce((s, it) => s + it.orcamento, 0);
  const nJogos = validos.reduce((s, it) => s + it.jogos.length, 0);
  const pLot = (it) => Math.max(it.planos[it.idx].pAlgum, it.jogos.cobertura?.depois || 0);
  const pAlgum = 1 - validos.reduce((s, it) => s * (1 - pLot(it)), 1);

  box.innerHTML = `
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi"><b>${brl(gasto)}</b><span>total a apostar</span></div>
      <div class="kpi"><b>${brl(Math.max(0, orc - gasto))}</b><span>troco (não deu para mais uma aposta)</span></div>
      <div class="kpi"><b>${nJogos}</b><span>jogo(s)</span></div>
      <div class="kpi"><b>${chanceTxt(pAlgum)}</b><span>chance de ganhar algum prêmio</span></div>
    </div>
    <div class="botoes" style="margin-bottom:16px">
      <button class="btn prim" id="o-salvar-tudo">💾 Salvar tudo em “Meus jogos”</button>
      <button class="btn" id="o-copiar-tudo">📋 Copiar tudo</button>
      <a class="btn" href="https://www.loteriasonline.caixa.gov.br" target="_blank" rel="noopener">Apostar na Caixa ↗</a>
    </div>
    <div class="grade">${R.itens.map((it, i) => {
      const cfg = LOTERIAS[it.lot];
      if (!it.planos.length) {
        return `<div class="cartao" style="--c:${cfg.cor};border-left:6px solid var(--c)"><h2>${cfg.nome}</h2>
          <p class="alerta">${brl(it.orcamento)} não paga uma aposta. Mínimo: ${brl(custoAposta(cfg, cfg.colunasSS ? 1 : cfg.apostaMin))}.</p></div>`;
      }
      const pl = it.planos[it.idx];
      return `<div class="cartao" style="--c:${cfg.cor};border-left:6px solid var(--c)">
        <div class="cabeca"><div><h2 style="margin:0">${cfg.nome} · ${brl(it.orcamento)}</h2>
          <div class="fraco">${it.idx === 0 ? '⭐ Melhor plano: ' : 'Plano escolhido: '}<b>${esc(pl.descricao)}</b> · ${brl(pl.custo)}${pl.troco > 0.009 ? ` · troco ${brl(pl.troco)}` : ''}</div></div>
          <div class="botoes">
            <button class="btn peq" data-regerar="${i}">🔄 Outros palpites</button>
            <button class="btn peq" data-salvar="${i}">💾 Salvar</button>
            <button class="btn peq" data-copiar="${i}">📋 Copiar</button></div></div>
        <div class="kpis" style="margin-bottom:10px">
          <div class="kpi"><b>${chanceTxt(pLot(it))}</b><span>chance de algum prêmio</span></div>
          <div class="kpi"><b>${chanceTxt(pl.pMax)}</b><span>chance do prêmio máximo</span></div>
        </div>
        ${it.planos.length > 1 ? `<details style="margin-bottom:10px"><summary class="fraco" style="cursor:pointer">Comparar ${it.planos.length} formas de gastar esse valor</summary>
          <div class="rolagem"><table><thead><tr><th></th><th>Formato</th><th class="n">Custo</th><th class="n">Algum prêmio</th><th class="n">Prêmio máximo</th></tr></thead><tbody>
          ${it.planos.map((q, k) => `<tr><td><input type="radio" name="pl${i}" data-item="${i}" data-plano="${k}" ${k === it.idx ? 'checked' : ''}></td><td>${k === 0 ? '⭐ ' : ''}${esc(q.descricao)}</td><td class="n">${brl(q.custo)}</td><td class="n">${chanceTxt(q.pAlgum)}</td><td class="n">${chanceTxt(q.pMax)}</td></tr>`).join('')}
          </tbody></table></div></details>` : ''}
        ${textoCobertura(it.jogos.cobertura)}
        ${listaJogos(cfg, it.jogos)}
      </div>`;
    }).join('')}</div>
    <p class="alerta" style="margin-top:16px">As chances acima são calculadas a partir das regras de cada loteria, sem contar Time do Coração e Mês da Sorte. A estratégia escolhida deixa os jogos equilibrados e variados, mas não muda essas probabilidades. Aposte só o que pode perder.</p>`;

  box.querySelectorAll('[data-plano]').forEach((r) => r.onchange = () => {
    const it = R.itens[Number(r.dataset.item)];
    it.idx = Number(r.dataset.plano);
    it.jogos = gerarParaPlano(it.lot, it.planos[it.idx], R.estrategia);
    renderOrcResultado();
  });
  box.querySelectorAll('[data-regerar]').forEach((b) => b.onclick = () => {
    const it = R.itens[Number(b.dataset.regerar)];
    it.jogos = gerarParaPlano(it.lot, it.planos[it.idx], R.estrategia);
    renderOrcResultado();
  });
  box.querySelectorAll('[data-salvar]').forEach((b) => b.onclick = () => {
    const it = R.itens[Number(b.dataset.salvar)];
    salvarEmMeus(it.lot, it.jogos); toast(`${it.jogos.length} jogo(s) salvos`);
  });
  const texto = (it) => `${LOTERIAS[it.lot].nome}\n${textoJogos(LOTERIAS[it.lot], it.jogos)}`;
  box.querySelectorAll('[data-copiar]').forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(texto(R.itens[Number(b.dataset.copiar)])); toast('Copiado!'); } catch { toast('Não foi possível copiar'); }
  });
  $('#o-salvar-tudo').onclick = () => { validos.forEach((it) => salvarEmMeus(it.lot, it.jogos)); toast(`${nJogos} jogo(s) salvos em “Meus jogos”`); };
  $('#o-copiar-tudo').onclick = async () => {
    try { await navigator.clipboard.writeText(validos.map(texto).join('\n\n')); toast('Copiado!'); } catch { toast('Não foi possível copiar'); }
  };
}

// ===================================================================== NOTÍCIAS
async function renderNoticias(main, cfg) {
  const token = renderToken;
  main.innerHTML = `<div class="titulo-secao"><h1>Notícias e palpites · ${cfg.nome}</h1><p>Agregado automaticamente da internet (Google Notícias).</p></div><div class="carregando">Buscando notícias…</div>`;
  try {
    const itens = await obterNoticias(S.lot);
    if (token !== renderToken) return;
    const busca = `https://news.google.com/search?q=${encodeURIComponent(cfg.nome + ' palpites')}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
    main.innerHTML = `<div class="titulo-secao"><h1>Notícias e palpites · ${cfg.nome}</h1><p>Agregado automaticamente da internet (Google Notícias).</p></div>
      <div class="grade g2">
        <div class="cartao">${itens == null ? `<p>No app do celular as notícias abrem direto no Google Notícias.</p><a class="btn prim" href="${busca}" target="_blank" rel="noopener">Ver notícias e palpites da ${esc(cfg.nome)} ↗</a>` : itens.map((n) => `<a class="noticia" href="${esc(n.link)}" target="_blank" rel="noopener"><strong>${esc(n.titulo)}</strong><small>${esc(n.fonte)} · ${n.data ? new Date(n.data).toLocaleString('pt-BR') : ''}</small></a>`).join('') || '<p class="fraco">Nada encontrado agora.</p>'}</div>
        <div class="cartao"><h3>Sobre “palpites” da internet</h3>
          <p>Palpites publicados em sites, vídeos e redes sociais <b>não têm poder de previsão</b>: cada sorteio é independente e todas as combinações têm exatamente a mesma chance.</p>
          <p>Há, porém, um efeito real: números muito divulgados são jogados por muita gente. Se eles saírem, o prêmio é dividido entre mais ganhadores. Por isso o gerador oferece a estratégia <b>Anti-popular</b>, que evita esses padrões.</p>
          <button class="btn prim" id="n-ger">Ir para o gerador</button></div>
      </div>`;
    $('#n-ger').onclick = () => irPara('gerador');
  } catch (e) {
    if (token !== renderToken) return;
    main.innerHTML = `<div class="cartao"><p class="alerta">Não foi possível buscar notícias: ${esc(e.message)}</p></div>`;
  }
}

// ===================================================================== boot
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
let eventoInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  eventoInstalar = e;
  const b = $('#btn-instalar');
  if (b) b.hidden = false;
});
$('#btn-instalar')?.addEventListener('click', async () => {
  if (!eventoInstalar) return;
  eventoInstalar.prompt();
  await eventoInstalar.userChoice.catch(() => {});
  eventoInstalar = null;
  $('#btn-instalar').hidden = true;
});
renderSeletor();
{
  const q = new URLSearchParams(location.search).get('secao');
  if (q && document.querySelector(`#secoes [data-secao="${CSS.escape(q)}"]`)) irPara(q); else render();
}
atualizarUltimos();
setInterval(atualizarUltimos, 60e3);
