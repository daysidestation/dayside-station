/**
 * Runs the root service worker (frontend/public/sw.js) in a simulated worker
 * scope, against the real WHATWG Response, so clone()/bodyUsed semantics are
 * the platform's and not a mock's approximation.
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const SW_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../frontend/public/sw.js'
);

export const ORIGIN = 'https://station.example';

/** Run sw.js in a fake worker scope and hand back the seams to poke at. */
function loadWorker({ network, installNetwork = u => new Response(`installed:${u}`), build = 'b1' }) {
  const listeners = new Map();
  const store = new Map();          // cacheName -> Map(url -> Response)
  const netLog = [];

  const cacheFor = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  const cacheApi = (name) => ({
    put: async (req, res) => { cacheFor(name).set(keyOf(req), res); },
    match: async (req) => cacheFor(name).get(keyOf(req))?.clone(),
    addAll: async (urls) => {
      for (const u of urls) {
        const response = installNetwork(u);
        if (!response?.ok) throw new TypeError('Request failed');
        cacheFor(name).set(keyOf(u), response);
      }
    },
    keys: async () => [...cacheFor(name).keys()].map((u) => new Request(ORIGIN + u)),
    delete: async (req) => cacheFor(name).delete(keyOf(req)),
  });

  const caches = {
    // Cache Storage is disk-backed. Resolving it on the microtask queue (as a
    // bare `async` would) lets a deferred clone sneak in before the browser
    // touches the body, which hides the very race this suite exists to catch.
    // A macrotask is the faithful model.
    open: (name) => new Promise((r) => setTimeout(() => r(cacheApi(name)), 0)),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (req) => {
      // A stored response can be read any number of times.
      for (const c of store.values()) { const hit = c.get(keyOf(req)); if (hit) return hit.clone(); }
      return undefined;
    },
  };

  const fetchImpl = async (req) => {
    const u = keyOf(req);
    netLog.push(u);
    const r = network(u);
    if (!r) throw new TypeError('NetworkError');
    return r;
  };

  const self = {
    addEventListener: (t, fn) => listeners.set(t, fn),
    skipWaiting: () => {},
    clients: { claim: () => {} },
    location: new URL(`${ORIGIN}/sw.js?v=${build}`),
  };

  const src = readFileSync(SW_PATH, 'utf8');
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', 'Response', 'Request', 'URL', src)(
    self, caches, fetchImpl, Response, Request, URL
  );

  return { listeners, store, netLog, caches };
}

/** Run the real install -> activate lifecycle before any fetch, as a browser does. */
export async function bootWorker(opts) {
  const w = loadWorker(opts);
  for (const phase of ['install', 'activate']) {
    const fn = w.listeners.get(phase);
    if (!fn) continue;
    let held;
    fn({ waitUntil: (p) => { held = p; } });
    if (held) await held;
  }
  return w;
}

const keyOf = (reqOrUrl) => {
  const raw = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
  const url = new URL(raw, ORIGIN);
  return url.pathname + url.search;
};

/** Dispatch a fetch event and return whatever the worker responded with. */
export async function dispatch(worker, { url, mode = 'no-cors', destination = '', method = 'GET', ...rest }) {
  const request = { url: ORIGIN + url, method, mode, destination, ...rest };
  let responded;
  const event = { request, respondWith: (p) => { responded = p; } };
  await worker.listeners.get('fetch')(event);
  return responded ? await responded : undefined;
}

/** Let every queued microtask/deferred cache write settle. */
export const settle = () => new Promise((r) => setTimeout(r, 5));
