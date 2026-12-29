/**
 * A headless browser on the disposable installation serve.mjs holds up.
 *
 * The page lives at https://default.test, an address nothing answers at: every request
 * it makes is carried to the installation's loopback port by this process, the way the
 * house's proxy would, and anything for another address is dropped. The browser keeps
 * its own cookies, so signing in is the page's own sign-in. Live connections are closed.
 */
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { atHome } from '../../../tests/_lib/atHome.mjs';

export const ORIGIN = 'https://default.test';

export function readState(file) {
  const state = JSON.parse(readFileSync(file, 'utf8'));
  if (!state.root?.startsWith('/tmp/dayside-access-e2e-') || !state.data?.startsWith(state.root + '/')) throw new Error('Not a disposable installation');
  return state;
}

/** One request to the installation, as the proxy would pass it on for somebody at home. `body` is a Buffer, a string or a value to send as JSON. */
export function send(state, { method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined || body === null ? null : Buffer.isBuffer(body) || typeof body === 'string' ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
    const json = payload && !Buffer.isBuffer(body) && typeof body !== 'string';
    const req = request({ host: '127.0.0.1', port: state.port, path, method, signal: AbortSignal.timeout(60000),
      headers: { ...headers, host: state.host, ...atHome,
        ...(json && { 'content-type': 'application/json' }), ...(payload && { 'content-length': payload.length }) },
    }, res => {
      const parts = [];
      res.on('data', part => parts.push(part)).on('error', reject).on('end', () => {
        const raw = Buffer.concat(parts);
        let value;
        try { value = JSON.parse(raw.toString('utf8')); } catch { /* not every answer is JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, raw, value, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] ?? null });
      });
    });
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}

const SAME_ORIGIN = { origin: ORIGIN, 'sec-fetch-site': 'same-origin' };

/** Signs a person in with today's sign-in and returns the headers that carry the session. */
export async function sessionFor(state, id) {
  const answer = await send(state, { method: 'POST', path: '/api/v1/auth/token', headers: SAME_ORIGIN, body: { username: id, password: state.passwords[id] } });
  if (!answer.cookie) throw new Error(`${id} could not sign in (${answer.status})`);
  return { ...SAME_ORIGIN, cookie: answer.cookie };
}

/** The status a caller gets. `headers` come from sessionFor; none is nobody. */
export async function ask(state, headers, method, path, body) {
  const answer = await send(state, { method, path: '/api/v1/' + path, headers: headers ?? SAME_ORIGIN, body });
  return { status: answer.status, value: answer.value };
}

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding', 'host']);

export async function openBrowser(state) {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  let closing = false;
  /** A window of its own: its cookies are one visitor's. `calls` lists every API answer it got. */
  // Tall, so a screenshot holds the whole page: Admin scrolls inside its own frame.
  async function visitor({ width = 1440, height = 2200 } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
    const calls = [];
    await context.routeWebSocket(/.*/, socket => socket.close());
    await context.route('**/*', async route => {
      if (closing) return;
      const asked = route.request();
      const url = new URL(asked.url());
      if (url.origin !== ORIGIN) return route.abort();
      // Closing the browser can interrupt the lookup or race its last reply.
      let rawHeaders;
      try {
        rawHeaders = await asked.allHeaders();
      } catch (error) {
        if (closing) return;
        throw error;
      }
      if (closing) return;
      const headers = Object.fromEntries(Object.entries(rawHeaders).filter(([name]) => !name.startsWith(':') && !HOP.has(name)));
      try {
        const answer = await send(state, { method: asked.method(), path: url.pathname + url.search, headers, body: asked.postDataBuffer() ?? undefined });
        if (url.pathname.startsWith('/api/')) calls.push({ method: asked.method(), path: url.pathname + url.search, status: answer.status });
        const out = [];
        for (const [name, value] of Object.entries(answer.headers)) {
          if (HOP.has(name)) continue;
          for (const one of Array.isArray(value) ? value : [value]) out.push({ name, value: one });
        }
        // The page requests /auth/me as soon as sign-in completes.
        const cookies = out.filter(row => row.name === 'set-cookie').map(row => row.value);
        if (cookies.length) await context.addCookies(cookies.map(text => cookieOf(text)).filter(Boolean));
        await route.fulfill({ status: answer.status, headers: Object.fromEntries(out.filter(row => row.name !== 'set-cookie').map(row => [row.name, row.value])), body: answer.raw });
      } catch { await route.abort().catch(() => {}); }
    });
    const page = await context.newPage();
    return { page, context, calls };
  }
  return {
    visitor,
    close() {
      closing = true;
      return browser.close();
    },
  };
}

/** A Set-Cookie line as the browser context takes it. */
function cookieOf(text) {
  const [pair, ...attributes] = text.split(';').map(part => part.trim());
  const at = pair.indexOf('=');
  if (at < 1) return null;
  const has = name => attributes.some(attribute => attribute.toLowerCase() === name);
  const valueOf = name => attributes.find(attribute => attribute.toLowerCase().startsWith(name + '='))?.slice(name.length + 1);
  const maxAge = Number(valueOf('max-age'));
  const expires = valueOf('expires');
  const sameSite = { strict: 'Strict', lax: 'Lax', none: 'None' }[valueOf('samesite')?.toLowerCase()] ?? 'Lax';
  return { name: pair.slice(0, at), value: pair.slice(at + 1), url: ORIGIN + (valueOf('path') ?? '/'), httpOnly: has('httponly'), secure: true, sameSite,
    ...(Number.isFinite(maxAge) && valueOf('max-age') ? { expires: Math.floor(Date.now() / 1000) + maxAge } : expires ? { expires: Math.floor(Date.parse(expires) / 1000) } : {}) };
}
