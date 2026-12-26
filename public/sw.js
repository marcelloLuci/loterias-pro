// Service worker: app funciona offline e guarda os últimos dados baixados.
const VERSAO = 'lp-v4';
const APP = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/config.js', 'js/stats.js', 'js/generator.js', 'js/budget.js', 'js/data.js', 'js/normaliza.js', 'js/cobertura.js', 'js/conferir.js', 'js/backup.js',
  'icons/icon-192.png', 'icons/icon-512.png',
];
const DADOS = 'lp-dados';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(APP.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO && k !== DADOS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const ehDado = url.pathname.includes('/api/') || url.pathname.includes('/dados/') || url.hostname.includes('caixa.gov.br') || url.hostname.includes('herokuapp.com');

  if (ehDado) {
    // dados: rede primeiro (sempre o mais novo), cache se estiver offline
    e.respondWith(fetch(req).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(DADOS).then((c) => c.put(req, copia)); }
      return r;
    }).catch(() => caches.match(req).then((r) => r || Response.error())));
    return;
  }
  if (url.origin !== location.origin) return;
  // app: cache primeiro e atualiza em segundo plano
  // ignoreSearch nas páginas: os atalhos (./?secao=…) também abrem offline
  e.respondWith(caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then((cache) => {
    const rede = fetch(req).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSAO).then((c) => c.put(req, copia)); }
      return r;
    }).catch(() => cache);
    return cache || rede;
  }));
});
