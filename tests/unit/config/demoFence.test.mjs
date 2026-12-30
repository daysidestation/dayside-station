/** After a retake, nothing that was open before it can write into the new household. */
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { demoHouseholdId } from '../../../__backend/src/0_system/config/demoHousehold.mjs';
import { DEMO_HEADER, DEMO_QUERY, demoPage } from '../../../__backend/src/0_system/http/demoPage.mjs';
import { finishRetake, giveId } from '../../../tools/config/demo/retakeFolder.mjs';
import { main as demoMoment } from '../../../tools/config/demo-moments.mjs';
import { put, readText, smallDemo } from '../../_lib/demoRetake.mjs';
import { startStation } from '../../_lib/demoStation.mjs';

const PAGE = '<!doctype html>\n<html><head><title>Station</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
const CHANGES = ['POST', 'PUT', 'PATCH', 'DELETE'];
let home; let frontendPath; let station; let extra;

const start = async (dataDir = home.dataDir, port = 0) => { station = await startStation({ dataDir, frontendPath, port }); return station; };
const restart = async () => { const { port } = station; await station.stop(); return start(home.dataDir, port); };
async function retake({ calledOff = false } = {}) {
  const { household } = home.prepare(`20270216T2212${String(retake.count = (retake.count ?? 9) + 1).padStart(2, '0')}-00000001`);
  giveId(household); // as makeHousehold does
  const rename = calledOff ? (from, to) => { if (from.includes('/new/')) throw new Error('disk trouble'); fs.renameSync(from, to); } : undefined;
  await finishRetake(home.dataDir, { runDir: home.runDir, log() {}, ...(rename && { rename }) });
  expect(home.inPlace()).toBe(calledOff ? 'old' : 'new');
  return restart();
}

/** What a page sends: a browser always adds Origin to a change. */
const ask = (method, id, { url = '/api/v1/notes', headers = {}, page = true } = {}) => fetch(station.url + url, {
  method, headers: { 'Content-Type': 'application/json', Connection: 'close', ...(page && { Origin: station.url }), ...(id && { [DEMO_HEADER]: id }), ...headers },
  ...(CHANGES.includes(method) && { body: '{"text":"honey"}' }),
});
/** Sends a note over a WebSocket. Gives 'sent', or the status it was refused with. */
async function sendNote(id, { page = true, origin = station.url } = {}) {
  const socket = new WebSocket(station.socketUrl + (id ? `?${DEMO_QUERY}=${id}` : ''), page ? { origin } : {});
  const refused = new Promise((resolve) => socket.on('unexpected-response', (_req, res) => { resolve(res.statusCode); socket.terminate(); }));
  socket.on('error', () => {});
  const result = await Promise.race([refused, once(socket, 'open').then(() => 'sent')]);
  if (result !== 'sent') return result;
  const before = station.written().length;
  socket.send(JSON.stringify({ topic: 'note', text: 'by socket' }));
  await vi.waitFor(() => expect(station.written()).toHaveLength(before + 1));
  socket.close();
  return result;
}

beforeEach(() => {
  home = smallDemo();
  extra = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-fence-'));
  frontendPath = path.join(extra, 'dist');
  put(frontendPath, { 'index.html': PAGE, 'app.js': '1', 'arcade-film.html': PAGE, 'crt-lab/index.html': PAGE });
});
afterEach(async () => {
  await station?.stop(); station = null;
  home.dispose();
  fs.rmSync(extra, { recursive: true, force: true });
});

describe('an ordinary household', () => {
  beforeEach(async () => {
    const dataDir = path.join(extra, 'data');
    // Even with an id file, which a demo's folder could have left behind.
    put(dataDir, { 'household/household.yml': { head: 'olive' }, 'system/demo-seed/household-id': 'a'.repeat(32) });
    await start(dataDir);
  });

  it('has no fence, and serves every page as the file it is', async () => {
    expect(station.demo).toBeNull();
    for (const url of ['/', '/index.html', '/fitness', '/arcade-film.html', '/crt-lab/']) {
      const response = await fetch(station.url + url);
      expect(await response.text(), url).toBe(PAGE);
      expect(response.headers.has(DEMO_HEADER)).toBe(false);
      expect(response.headers.has('Last-Modified')).toBe(true); // sent as a file
    }
    expect(station.logged.filter(([event]) => event.startsWith('demo'))).toEqual([]);
  });

  it('answers requests and WebSockets the same with an id, with another one and without', async () => {
    for (const id of [undefined, 'a'.repeat(32), 'nonsense']) {
      for (const method of ['GET', ...CHANGES]) expect((await ask(method, id)).status, `${method} ${id}`).toBe(200);
      expect(await sendNote(id)).toBe('sent');
    }
    expect(station.written()).toHaveLength(15);
    expect(station.reached).toHaveLength(15);
    // Not even the name the demo uses is taken out of an address.
    expect(await (await ask('GET', undefined, { url: `/api/v1/notes?${DEMO_QUERY}=1&a=2&` })).json()).toMatchObject({ query: { [DEMO_QUERY]: '1', a: '2' } });
  });

  it('is what a demo without an id gets too, with a warning', async () => {
    await station.stop();
    await start();
    expect(station.demo).toBeNull();
    expect((await ask('POST')).status).toBe(200);
    expect(station.logged.map(([event]) => event)).toContain('demo.household_id_missing');
  });
});

describe('the id of a demo household', () => {
  it('is given once, and only by the demo\'s own tools', async () => {
    const before = readText(home.dataDir, 'household/household.yml');
    await demoMoment(['finish', '--data-dir', home.dataDir, '--run-dir', home.runDir]);
    const id = demoHouseholdId(home.dataDir);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    await demoMoment(['finish', '--data-dir', home.dataDir, '--run-dir', home.runDir]);
    expect(demoHouseholdId(home.dataDir)).toBe(id);
    expect(readText(home.dataDir, 'household/household.yml')).toBe(before);
  });
});

describe('a demo', () => {
  let old;
  beforeEach(async () => { giveId(home.dataDir); old = demoHouseholdId(home.dataDir); await start(); });

  it('puts the id in every page, before any other script', async () => {
    for (const url of ['/', '/index.html', '/fitness', '/arcade-film.html', '/crt-lab/', '/crt-lab/index.html']) {
      const response = await fetch(station.url + url);
      const html = await response.text();
      expect(html, url).toContain(`"id":"${old}"`);
      expect(html.indexOf(old), url).toBeLessThan(html.indexOf('/app.js'));
      expect(html.replace(/<script>\(function demoPage.*?<\/script>/s, ''), url).toBe(PAGE);
      expect(response.headers.get('Cache-Control'), url).toContain('no-store');
    }
    expect(await (await fetch(`${station.url}/app.js`)).text()).toBe('1');
  });

  it('works for a page of this household', async () => {
    for (const method of ['GET', ...CHANGES]) expect((await ask(method, old)).status, method).toBe(200);
    expect(await sendNote(old)).toBe('sent');
    // As a beacon sends it. The routes never see the id.
    expect(await (await ask('POST', null, { url: `/api/v1/notes?a=1&${DEMO_QUERY}=${old}&b=2` })).json()).toMatchObject({ query: { a: '1', b: '2' } });
    expect(station.written()).toHaveLength(6);
    expect(station.reached.at(-1)).toBe('POST /api/v1/notes?a=1&b=2');
  });

  it('refuses every change and WebSocket of a page from before a retake, before anything has read it', async () => {
    await retake();
    expect(station.demo.id).not.toBe(old);
    for (const id of [old, undefined, '', `${station.demo.id}, ${old}`]) {
      for (const method of CHANGES) {
        const response = await ask(method, id);
        expect([response.status, response.headers.get(DEMO_HEADER)], `${method} ${id}`).toEqual([409, 'restarted']);
        expect(await response.json()).toMatchObject({ code: 'demo_restarted' });
      }
      expect(await sendNote(id)).toBe(409);
    }
    expect((await ask('POST', null, { url: `/api/v1/notes?${DEMO_QUERY}=${old}` })).status).toBe(409);
    // Reads: an old page's are refused, and pictures, which cannot carry an id, are not.
    expect((await ask('GET', old)).status).toBe(409);
    expect(station.reached).toEqual([]);
    expect((await ask('GET')).status).toBe(200);
    expect(station.written()).toEqual([]);
    expect(station.bus.getClientCount()).toBe(0);

    expect((await ask('POST', station.demo.id)).status).toBe(200);
    expect(await sendNote(station.demo.id)).toBe('sent');
  });

  it('keeps taking what programs and devices send, before and after a retake', async () => {
    for (const again of [false, true]) {
      if (again) await retake();
      expect((await ask('POST', null, { page: false })).status).toBe(200); // command line, sensor bridge, phone app
      expect((await ask('POST', null, { page: false, headers: { Origin: 'chrome-extension://abc', 'Sec-Fetch-Site': 'none' } })).status).toBe(200);
      expect(await sendNote(null, { page: false })).toBe('sent'); // the demo's finger reader
      expect(await sendNote(null, { origin: 'file://' })).toBe('sent'); // relay firmware
      expect(station.written()).toHaveLength(4);
    }
  });

  it('leaves open pages working when a retake was called off', async () => {
    const grant = station.grant();
    await retake({ calledOff: true });
    expect(station.demo.id).toBe(old);
    expect((await ask('POST', old)).status).toBe(200);
    expect(await sendNote(old)).toBe('sent');
    expect(station.accepts(grant)).toEqual([true, true]);
  });

  it('refuses links and tickets signed before a retake, and takes them after a mere restart', async () => {
    const grant = station.grant();
    await restart();
    expect(station.accepts(grant)).toEqual([true, true]);
    await retake();
    expect(station.accepts(grant)).toEqual([false, false]);
    expect(station.accepts(station.grant())).toEqual([true, true]);
  });
});

describe('the page of a demo', () => {
  const [one, two] = ['1'.repeat(32), '2'.repeat(32)];
  const answer = (status, headers) => () => new Response('{}', { status, headers });
  /** A page in a browser that keeps its storage from page to page. */
  function open(id, { saved = { local: {}, session: {} }, respond = answer(200) } = {}) {
    const { window } = new JSDOM(PAGE, { url: 'http://station.test/fitness' });
    for (const [name, values] of Object.entries(saved)) for (const [key, value] of Object.entries(values)) window[`${name}Storage`].setItem(key, value);
    const sent = [];
    window.Headers = Headers;
    window.fetch = async (input, init) => { sent.push([String(input.url ?? input), init?.headers]); return respond(); };
    window.Navigator.prototype.sendBeacon = (url) => { sent.push([url]); return true; };
    const sockets = [];
    window.WebSocket = class extends window.EventTarget { constructor(url) { super(); this.url = url; sockets.push(this); } };
    const { getItem, key } = window.Storage.prototype;
    const count = Object.getOwnPropertyDescriptor(window.Storage.prototype, 'length').get;
    const all = (store) => Object.fromEntries(Array.from({ length: count.call(store) }, (_, index) => key.call(store, index)).map((name) => [name, getItem.call(store, name)]));
    const reload = vi.fn();
    demoPage(window, { id, header: DEMO_HEADER, query: DEMO_QUERY, reload });
    return { window, sent, sockets, reload, save: () => ({ local: all(window.localStorage), session: all(window.sessionStorage) }) };
  }

  it('sends its id to the station and to nobody else', async () => {
    const { window, sent, sockets } = open(one);
    await window.fetch('/api/v1/notes?a=1', { method: 'POST', headers: { 'X-Mine': 'yes' } });
    await window.fetch({ url: 'http://station.test/api', headers: new Headers({ 'X-Mine': 'yes' }) });
    await window.fetch('http://127.0.0.1:8773/beat', { headers: { 'X-Mine': 'yes' } });
    expect(sent.slice(0, 2).map(([, headers]) => [headers.get(DEMO_HEADER), headers.get('X-Mine')])).toEqual([[one, 'yes'], [one, 'yes']]);
    expect(sent[2][1]).toEqual({ 'X-Mine': 'yes' });
    window.navigator.sendBeacon('/api/v1/notes?a=1');
    window.navigator.sendBeacon('https://example.com/');
    expect(sent.slice(3)).toEqual([[`http://station.test/api/v1/notes?a=1&${DEMO_QUERY}=${one}`], ['https://example.com/']]);
    new window.WebSocket('ws://station.test/ws'); new window.WebSocket('ws://localhost:8770/midi');
    expect(sockets.map(({ url }) => url)).toEqual([`ws://station.test/ws?${DEMO_QUERY}=${one}`, 'ws://localhost:8770/midi']);
  });

  it('cannot find what a page of an earlier household saved, and stays signed in', () => {
    const before = open(one, { saved: { local: { ds_token: 'olive', 'feed:queue': 'from before there were ids' }, session: {} } });
    expect(before.window.localStorage.getItem('ds_token')).toBe('olive');
    expect(before.window.localStorage.getItem('feed:queue')).toBeNull();
    before.window.localStorage.setItem('feed:queue', '["old"]');
    before.window.sessionStorage.setItem('draft', 'old');
    expect(before.window.localStorage.length).toBe(2);

    const same = open(one, { saved: before.save() });
    expect(same.window.localStorage.getItem('feed:queue')).toBe('["old"]');
    expect(same.window.sessionStorage.getItem('draft')).toBe('old');

    const after = open(two, { saved: before.save() });
    expect(after.window.localStorage.getItem('ds_token')).toBe('olive');
    expect([after.window.localStorage.getItem('feed:queue'), after.window.sessionStorage.getItem('draft')]).toEqual([null, null]);
    expect(Array.from({ length: after.window.localStorage.length }, (_, index) => after.window.localStorage.key(index))).toEqual(['ds_token']);
    // Gone for good, except what was never the demo's.
    expect(Object.keys(after.save().local).sort()).toEqual([`demo:${two}:ds_token`, 'demo:last', 'ds_token', 'feed:queue'].sort());
    after.window.localStorage.clear();
    expect(after.save().local['feed:queue']).toBe('from before there were ids');
  });

  it('names a key the way the app wrote it when another tab changes it', () => {
    const { window } = open(one);
    const keys = [`demo:${one}:ds_token`, `demo:${two}:ds_token`, null].map((key) => new window.StorageEvent('storage', { key }).key);
    expect(keys).toEqual(['ds_token', `demo:${two}:ds_token`, null]);
  });

  it('reloads once when it is refused, and after three times in a minute only offers to', async () => {
    let saved;
    for (let round = 1; round <= 3; round += 1) {
      const page = open(one, { saved, respond: answer(409, { [DEMO_HEADER]: 'restarted' }) });
      await Promise.all([page.window.fetch('/a'), page.window.fetch('/b')]);
      expect(page.reload).toHaveBeenCalledTimes(1);
      expect(page.window.document.querySelector('button')).toBeNull();
      saved = page.save();
    }
    const page = open(one, { saved, respond: answer(409, { [DEMO_HEADER]: 'restarted' }) });
    await page.window.fetch('/a');
    expect(page.reload).not.toHaveBeenCalled();
    page.window.document.querySelector('button').click();
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('stays on a conflict of the app itself, and when the station is away', async () => {
    const conflict = open(one, { respond: answer(409) });
    expect((await conflict.window.fetch('/a')).status).toBe(409);
    const away = open(one, { respond: () => { throw new TypeError('Failed to fetch'); } });
    await expect(away.window.fetch('/a')).rejects.toThrow('Failed to fetch');
    for (const { reload } of [conflict, away]) expect(reload).not.toHaveBeenCalled();
  });

  it('asks why when a WebSocket was refused, not when an open one closed', async () => {
    const { window, sent, sockets, reload } = open(one, { respond: answer(409, { [DEMO_HEADER]: 'restarted' }) });
    const [closed, refused] = [new window.WebSocket('/ws'), new window.WebSocket('/ws')];
    expect(sockets).toHaveLength(2);
    closed.dispatchEvent(new window.Event('open'));
    closed.dispatchEvent(new window.Event('close'));
    expect(sent).toEqual([]);
    refused.dispatchEvent(new window.Event('close'));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sent[0][0]).toBe('/healthz');
  });
});

it('is wired into the server the way it is tested here', () => {
  const [server, app] = ['5_composition/serverMain.mjs', 'app.mjs'].map((file) => readText('__backend/src', file));
  expect(server).toContain('const demo = isDocker ? openDemoFence({ dataDir, logger }) : null;');
  expect(server).toContain("server.on('request', demo ? demo.guard(handleRequest) : handleRequest);");
  expect(app).toContain('const grantSecret = demo ? demo.grantSecret(jwtSecret) : jwtSecret;');
  expect(app).toContain('refuseUpgrade: demo?.refusesSocket,');
  expect(app).toContain('pages: demo?.pages(frontendPath)');
  // Only session authentication uses the original secret. A property named
  // jwtSecret can also carry the per-retake grant secret to a service.
  const uses = app.replace(/\s+/g, ' ')
    .replace("const jwtSecret = authConfig?.jwt?.secret || '';", '')
    .replace('const grantSecret = demo ? demo.grantSecret(jwtSecret) : jwtSecret;', '')
    .replace('tokenResolver({ jwtSecret, jwtConfig, sessionStore: authSessionStore', '')
    .replace('tokenOptions: { jwtSecret, jwtConfig, sessionStore: authSessionStore }', '')
    .replace('authService, jwtSecret, jwtConfig, roles:', '')
    .replaceAll('jwtSecret: grantSecret', '');
  expect(uses).not.toMatch(/\bjwtSecret\b/);
});
