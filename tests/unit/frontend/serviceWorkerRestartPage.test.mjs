/**
 * What the root service worker shows when the station cannot answer a page:
 * the restart page after a gateway error, the same page in other words when
 * there is no network, and never a page the station itself sent.
 */
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { bootWorker, dispatch, ORIGIN, settle } from '../../_lib/serviceWorkerHarness.mjs';
import { crossOriginIsolationHeaders } from '../../../__backend/src/4_api/middleware/platformHttp.mjs';
import { createSetupApp } from '../../../__backend/src/4_api/setup/setupApp.mjs';

const RESTART_PAGE = '<html lang="en" data-reason="restarting">restart page</html>';
const html = (body, init = {}) => new Response(body, { ...init, headers: { 'Content-Type': 'text/html', ...init.headers } });
const bareProxyPage = (status) => html(`<center><h1>${status}</h1></center><hr><center>openresty</center>`, { status });
const installNetwork = (u) => html(u.startsWith('/restarting.html') ? RESTART_PAGE : `installed:${u}`);
const open = (w, url, extra) => dispatch(w, { url, mode: 'navigate', destination: 'document', ...extra });

/** A worker whose network can be changed between requests. */
async function station(first = () => html('live')) {
  const net = { answer: first };
  const w = await bootWorker({ installNetwork, network: (u) => net.answer(u) });
  return { w, net };
}

describe('restarting.html', () => {
  const file = (name) => readFileSync(new URL(`../../../frontend/${name}`, import.meta.url), 'utf8');
  const page = file('public/restarting.html');

  it('asks the station for nothing but its build note', () => {
    const addresses = [...page.matchAll(/(?:src|href)=["']([^"']+)|url\(([^)]+)\)|fetch\('([^']+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(addresses.filter((a) => !/^(data:|#)/.test(a))).toEqual(['/build.txt?t=']);
  });

  it('carries the current logo with its turning sun', () => {
    const shapes = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(shapes(page)).toEqual(shapes(file('../__docs/assets/branding/motion/mark-idle.svg')));
  });
});

describe('sw.js — while the station restarts', () => {
  it.each([502, 503, 504])('shows the restart page for a bare %i from the proxy', async (status) => {
    const { w } = await station(() => bareProxyPage(status));
    const res = await open(w, '/admin/household?tab=2');
    const body = await res.text();
    expect(body).toContain('restart page');
    expect(body).toContain('data-reason="restarting"');
    expect(body).not.toContain('openresty');
    // Still a failure to anything that watches statuses, and never stored.
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    // Matches the station's own pages, so a frame or an opener keeps working.
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
  });

  it('says the station cannot be reached when there is no network', async () => {
    const { w } = await station(() => null);
    const res = await open(w, '/admin');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('data-reason="offline"');
  });

  it('gets out of the way as soon as the station answers', async () => {
    const { w, net } = await station(() => bareProxyPage(502));
    expect(await (await open(w, '/admin')).text()).toContain('restart page');
    net.answer = () => html('live again');
    const res = await open(w, '/admin');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('live again');
  });

  it('never stores the proxy error or the restart page as the shell', async () => {
    const { w, net } = await station(() => html('good shell'));
    await (await open(w, '/feed')).text();
    await settle();
    net.answer = () => bareProxyPage(502);
    await (await open(w, '/feed')).text();
    await settle();
    net.answer = () => null;
    expect(await (await open(w, '/feed')).text()).toBe('good shell');
  });

  it('leaves the restart page’s own check to the network', async () => {
    const { w } = await station();
    expect(await dispatch(w, { url: '/build.txt?t=1' })).toBeUndefined();
  });

  it('keeps the restart page when old shell entries are trimmed', async () => {
    const { w, net } = await station((u) => new Response(u));
    for (let i = 0; i < 140; i += 1) {
      await (await dispatch(w, { url: `/icons/${i}.png`, destination: 'image' })).text();
    }
    await settle();
    await settle();
    net.answer = () => bareProxyPage(502);
    expect(await (await open(w, '/admin')).text()).toContain('restart page');
  });

  it('asks for the page under this build, and a failed download does not install the worker', async () => {
    const asked = [];
    await bootWorker({ network: () => null, build: 'abc', installNetwork: (u) => { asked.push(u); return installNetwork(u); } });
    expect(asked).toContain('/restarting.html?v=abc');
    await expect(bootWorker({ network: () => null, installNetwork: () => bareProxyPage(502) })).rejects.toThrow();
  });
});

describe('sw.js — a failure the station itself sent', () => {
  /** The station's real middleware and setup server, answered through the worker. */
  async function through(app, url) {
    const sent = await request(app).get(url);
    const { w } = await station(() => new Response(sent.text, { status: sent.status, headers: sent.headers }));
    return { sent, res: await open(w, url) };
  }

  it('passes on a 503 from the running station', async () => {
    const app = express();
    app.use(crossOriginIsolationHeaders);
    app.get('/admin', (_req, res) => res.status(503).json({ code: 'access_surface_unavailable' }));
    const { res } = await through(app, '/admin');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'access_surface_unavailable' });
  });

  it('passes on the first-time setup page, which is a 503 on purpose', async () => {
    const frontendPath = mkdtempSync(path.join(tmpdir(), 'sw-setup-'));
    writeFileSync(path.join(frontendPath, 'index.html'), '<html>setup shell</html>');
    const { sent, res } = await through(createSetupApp({ setup: {}, frontendPath, onCreated() {} }), '/');
    expect(sent.status).toBe(503);
    expect(await res.text()).toBe('<html>setup shell</html>');
  });

  it.each([404, 500])('passes on a %i', async (status) => {
    const { w } = await station(() => html('the station’s own words', { status }));
    const res = await open(w, '/nowhere');
    expect(res.status).toBe(status);
    expect(await res.text()).toBe('the station’s own words');
  });
});

describe('sw.js — Share', () => {
  it('turns the share-sheet POST into /share without the network, even in a restart', async () => {
    const { w } = await station(() => bareProxyPage(502));
    const data = new FormData();
    data.set('text', 'an article');
    data.set('url', 'https://example.org/a');
    const res = await dispatch(w, { url: '/share', method: 'POST', mode: 'navigate', formData: async () => data });
    expect(res.status).toBe(303);
    const target = new URL(res.headers.get('location'));
    expect(target.origin + target.pathname).toBe(`${ORIGIN}/share`);
    expect(new URLSearchParams(target.hash.slice(1)).get('url')).toBe('https://example.org/a');
  });

  it.each([['restarting', () => bareProxyPage(502)], ['offline', () => null]])(
    'waits on the restart page while %s, so what was shared stays in the address', async (reason, answer) => {
      const { w } = await station(answer);
      expect(await (await open(w, '/share')).text()).toContain(`data-reason="${reason}"`);
    });

  it('passes the live page through and never stores it as the shell', async () => {
    const { w, net } = await station((u) => html(`live:${u}`));
    expect(await (await open(w, '/share')).text()).toBe('live:/share');
    await settle();
    net.answer = () => null;
    expect(await (await open(w, '/feed')).text()).not.toContain('/share');
  });
});

describe('sw.js — Feed offline', () => {
  const shell = '<div id="root"></div><script type="module" src="/assets/index-AbCdEf12-b1.js"></script>';

  it('opens the shell when its program is stored too', async () => {
    const { w, net } = await station((u) => (u.startsWith('/assets/') ? new Response('app') : html(shell)));
    await (await open(w, '/feed')).text();
    await (await dispatch(w, { url: '/assets/index-AbCdEf12-b1.js', destination: 'script' })).text();
    await settle();
    net.answer = () => null;
    for (const url of ['/feed', '/feed/reader?view=offline']) {
      const res = await open(w, url);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(shell);
    }
  });

  it('shows the restart page when the shell could not start', async () => {
    const { w, net } = await station(() => html(shell));
    await (await open(w, '/feed')).text();
    await settle();
    net.answer = () => null;
    expect(await (await open(w, '/feed')).text()).toContain('data-reason="offline"');
  });

  it('shows the restart page in a restart: every read would still fail', async () => {
    const { w } = await station(() => bareProxyPage(502));
    expect(await (await open(w, '/feed')).text()).toContain('data-reason="restarting"');
  });

  it('keeps only app pages as the shell', async () => {
    const { w, net } = await station((u) => {
      if (u === '/build.txt') return new Response('2026-12-26', { headers: { 'Content-Type': 'text/plain' } });
      return html(u === '/feed' ? 'app' : 'a film page');
    });
    await (await open(w, '/feed')).text();
    await settle();
    await (await open(w, '/build.txt')).text();
    await (await open(w, '/arcade-film.html')).text();
    await settle();
    net.answer = () => null;
    expect(await (await open(w, '/feed')).text()).toBe('app');
  });
});

describe('sw.js — assets during a restart', () => {
  it('serves a stored hashed asset and does not store a gateway error for a new one', async () => {
    const { w, net } = await station(() => new Response('v1'));
    const asset = { url: '/assets/App-Cfv6ji5r-b1.js', destination: 'script' };
    await (await dispatch(w, asset)).text();
    await settle();
    net.answer = () => bareProxyPage(502);
    expect(await (await dispatch(w, asset)).text()).toBe('v1');
    const fresh = { url: '/assets/New-Abcdef12-b2.js', destination: 'script' };
    expect((await dispatch(w, fresh)).status).toBe(502);
    await settle();
    net.answer = () => new Response('v2');
    expect(await (await dispatch(w, fresh)).text()).toBe('v2');
  });
});
