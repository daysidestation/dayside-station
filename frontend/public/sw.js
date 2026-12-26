// Shared Dayside Station shell cache. User-specific API/media responses are never
// cached here; Feed offline editions live in user-scoped IndexedDB.
//
// v2: v1 wrote nothing at runtime. It cloned each response inside the async
// continuation of caches.open(), by which point the consumer had already begun
// reading the body, so clone() threw and the put never ran. The only entries
// the cache ever held were the two seeded at install, which is also why the
// offline fallback served a shell frozen at whenever this file last changed.
const SHELL_CACHE = 'dayside-shell-v2';
const SHELL_URLS = ['/', '/manifest.json'];

// The page shown while the station cannot answer. It needs nothing else from
// the station. It has a cache of its own, because trim() empties the shell
// cache from the front, where everything stored at install sits. The build id
// this worker was registered with keeps the address new after each deploy.
const RESTART_CACHE = 'dayside-restart-page';
const RESTART_URL = '/restarting.html' + self.location.search;

// Vite emits content-hashed bundles into /assets (CardGame-BDscaYCL.js). The
// hash IS the version, so those may be served from cache indefinitely. Anything
// shipped under a stable name -- icons, fonts, manifest -- must revalidate, or
// the first byte ever fetched wins permanently and no amount of hard-refreshing
// at the kiosk dislodges it. Anything that does not clearly look hashed falls
// through to the revalidating path, so a miss here costs freshness, never
// correctness.
const IMMUTABLE = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

// A hashed asset is never evicted by a newer build, so entries accumulate one
// deploy at a time on a kiosk that runs for months. Keep the tail bounded.
const MAX_ENTRIES = 120;

function trim(cache) {
  return cache.keys().then(keys => {
    if (keys.length <= MAX_ENTRIES) return undefined;
    // Cache.keys() resolves in insertion order, so the front is the oldest.
    return Promise.all(keys.slice(0, keys.length - MAX_ENTRIES).map(key => cache.delete(key)));
  });
}

// Clone BEFORE the response is handed onward: clone() throws once the body has
// been consumed, and the consumer starts reading the moment we return. The
// write itself is fire-and-forget, and a failed one must never surface as a
// page error.
function cacheCopy(key, response) {
  if (!response || !response.ok) return response;
  const copy = response.clone();
  caches.open(SHELL_CACHE)
    .then(cache => cache.put(key, copy).then(() => trim(cache)))
    .catch(() => {});
  return response;
}

// A gateway error is the reverse proxy speaking: it is up, the station is not.
// The station can also send these statuses itself (first-time setup answers `/`
// with 503 and its setup page), and those must reach the person. It puts one of
// these headers on everything it sends for a page; a proxy adds neither.
function isGatewayError(response) {
  return [502, 503, 504].includes(response.status)
    && !response.headers.has('cross-origin-embedder-policy')
    && !response.headers.has('document-policy');
}

// The status stays a failure. A kiosk that sees it keeps its own retry, and
// nothing that watches statuses takes an outage for a working page.
// The two cross-origin headers match the station's pages, so a frame or an
// opener that works with them works with this page.
async function restartPage(reason) {
  const stored = await (await caches.open(RESTART_CACHE)).match(RESTART_URL);
  if (!stored) return undefined;
  const text = (await stored.text()).replace('data-reason="restarting"', `data-reason="${reason}"`);
  return new Response(text, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '5',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  });
}

// The shell is the app's own page. A text file or a page of its own, such as
// /build.txt or /arcade-film.html, opens as a navigation too and is not it.
function isAppPage(url, response) {
  return !/\.[a-z0-9]+$/i.test(url.pathname) && /^text\/html/i.test(response.headers.get('content-type') || '');
}

// Feed keeps articles on the device, so it is useful with no network. Its shell
// can start only when the scripts that page names are stored as well.
async function offlineShell(url) {
  if (!/^\/feed(?:\/|$)/.test(url.pathname)) return undefined;
  const shell = await caches.match('/');
  if (!shell) return undefined;
  const scripts = [...(await shell.clone().text()).matchAll(/<script[^>]+src="(\/assets\/[^"]+)"/g)];
  const stored = await Promise.all(scripts.map(([, src]) => caches.match(src)));
  return stored.every(Boolean) ? shell : undefined;
}

self.addEventListener('install', event => {
  event.waitUntil(Promise.all([
    caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL_URLS)),
    caches.open(RESTART_CACHE).then(cache => cache.addAll([RESTART_URL])),
  ]));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key.startsWith('dayside-shell-') && key !== SHELL_CACHE)
      .map(key => caches.delete(key)))),
    // Earlier builds' restart pages.
    caches.open(RESTART_CACHE).then(cache => cache.keys().then(keys => Promise.all(keys
      .filter(({ url }) => !url.endsWith(RESTART_URL))
      .map(key => cache.delete(key))))),
  ]));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Web Share Target handoff. Never cache or forward the POST, and never
  // treat it as permission to dispatch. The fragment stays in the browser.
  if (request.method === 'POST' && request.mode === 'navigate'
      && url.origin === self.location.origin && url.pathname === '/share') {
    event.respondWith((async () => {
      const target = new URL('/share', self.location.origin);
      try {
        const data = await request.formData();
        const fields = new URLSearchParams();
        for (const key of ['text', 'url', 'title']) {
          const value = data.get(key);
          if (typeof value === 'string' && value) fields.set(key, value);
        }
        if (fields.toString().length <= 65536) target.hash = fields.toString();
      } catch { /* Leave the manual entry field available. */ }
      return Response.redirect(target, 303);
    })());
    return;
  }
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return;

  if (request.mode === 'navigate') {
    // A Response retains its request URL, even under a different cache key, so
    // a /share page is never stored as the shell.
    const share = /^\/share(?:\/|$)/.test(url.pathname);
    event.respondWith((async () => {
      let response;
      try {
        response = await fetch(request);
      } catch (error) {
        const page = await offlineShell(url) || await restartPage('offline') || await caches.match('/');
        if (page) return page;
        throw error;
      }
      if (isGatewayError(response)) return await restartPage('restarting') || response;
      return share || !isAppPage(url, response) ? response : cacheCopy('/', response);
    })());
    return;
  }

  if (!['script', 'style', 'font', 'image'].includes(request.destination)) return;

  if (IMMUTABLE.test(url.pathname)) {
    event.respondWith(caches.match(request)
      .then(cached => cached || fetch(request).then(response => cacheCopy(request, response))));
    return;
  }

  // Stable-named asset: the network decides, the cache is only the offline net.
  event.respondWith(fetch(request)
    .then(response => cacheCopy(request, response))
    .catch(() => caches.match(request)));
});
