/**
 * Service worker: guarda todos os ficheiros de uma versão da app numa cache própria e serve-os sem internet.
 * As três constantes são postas aqui por scripts/construir.mjs.
 */
declare const VERSAO: string;
/** Página da versão. */
declare const PAGINA: string;
/** Caminho e SHA-256 de cada ficheiro. */
declare const FICHEIROS: [string, string][];

const eu = self as unknown as ServiceWorkerGlobalScope;
// O caminho entra no nome porque a mesma origem (utilizador.github.io) pode ter mais do que uma app.
const PREFIXO = `planos777:${new URL(eu.registration.scope).pathname}:`;
const CACHE = PREFIXO + VERSAO;

/**
 * Com "integrity", se o servidor ainda estiver a publicar e devolver um ficheiro de outra versão, a instalação
 * falha toda e continua a versão anterior. O navegador tenta de novo mais tarde.
 */
async function guardarFicheiros(): Promise<void> {
  const cache = await caches.open(CACHE);
  await cache.addAll(FICHEIROS.map(([caminho, sha]) => new Request(caminho, { cache: 'reload', integrity: `sha256-${sha}` })));
}

eu.addEventListener('install', (ev) => ev.waitUntil(guardarFicheiros()));

// Sem skipWaiting na instalação: a versão nova espera que ele toque em Atualizar.
eu.addEventListener('message', (ev) => {
  if (ev.data === 'atualizar') void eu.skipWaiting();
  // O telemóvel pode ter apagado a cache sem tirar o service worker: volta a enchê-la.
  if (ev.data === 'guardar') ev.waitUntil(guardarFicheiros().catch(() => {}).then(() => ev.ports[0]?.postMessage('acabou')));
});

eu.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((nomes) => Promise.all(
    nomes.filter((n) => n.startsWith(PREFIXO) && n !== CACHE).map((n) => caches.delete(n)),
  )));
});

eu.addEventListener('fetch', (ev) => {
  const { request } = ev;
  if (request.method !== 'GET' || !request.url.startsWith(eu.registration.scope)) return;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const guardado = await cache.match(request.mode === 'navigate' ? PAGINA : request, { ignoreSearch: true });
    return guardado ?? fetch(request);
  })());
});
