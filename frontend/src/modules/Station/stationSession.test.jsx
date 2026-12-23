import { render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { createPublicKey, verify, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDeviceId } from '../../lib/deviceIdentity.js';
import PairPage, { pageAfterPairing } from './PairPage.jsx';
import { askToPair, isPairedScreen, openStationSession, pairingKey, startStation } from './stationSession.js';

let saved, server, posts;
const paired = { householdId: 'home', credentialId: 'screen.den', id: 'den', version: 1 };

/** Just enough of IndexedDB for one row. It keeps the key object itself, as a browser does. */
const database = { open() {
  const open = {};
  const objectStore = () => ({ get: () => ({ result: saved }), put: value => { saved = value; return {}; } });
  open.result = { close() {}, createObjectStore() {}, transaction() {
    const transaction = { objectStore };
    queueMicrotask(() => queueMicrotask(() => transaction.oncomplete()));
    return transaction;
  } };
  queueMicrotask(() => open.onsuccess());
  return open;
} };
const answer = (status, body = {}) => ({ ok: status === 200, status, json: async () => body });
const challenge = 'dayside.station.session.v1~home~screen.den~1~99~abc';

beforeEach(() => {
  saved = undefined;
  posts = [];
  window.localStorage.clear();
  vi.stubGlobal('indexedDB', database);
  vi.stubGlobal('crypto', webcrypto);
  server = { pair: () => answer(200, { code: 'ABCDEFGH', expiresAt: 1 }), challenge: () => answer(200, { challenge }), session: () => answer(200, { expiresAt: 1 }) };
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const name = url.split('/').at(-1);
    posts.push([name, JSON.parse(init.body)]);
    return server[name](JSON.parse(init.body));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const pair = async () => { server.pair = () => answer(200, { paired }); await askToPair(await pairingKey()); };
const show = go => render(<MantineProvider><PairPage go={go} /></MantineProvider>);

it('signs the challenge with a key that cannot leave the browser', async () => {
  for (let turn = 0; turn < 12; turn += 1) {
    saved = undefined;
    await pair();
    expect(saved.privateKey.extractable).toBe(false);
    await openStationSession();
    const { signature, browser } = posts.at(-1)[1];
    expect(browser).toBe(true);
    const key = createPublicKey({ key: Buffer.from(saved.publicKey, 'base64'), format: 'der', type: 'spki' });
    expect(verify('sha256', Buffer.from(challenge), key, Buffer.from(signature, 'base64'))).toBe(true);
  }
});

it('refuses to sign a challenge made for another screen', async () => {
  await pair();
  server.challenge = () => answer(200, { challenge: challenge.replace('screen.den', 'screen.attic') });
  await expect(openStationSession()).rejects.toThrow('Unexpected');
  expect(posts.map(([name]) => name)).not.toContain('session');
});

it('shows one code across reloads, then moves on once approved', async () => {
  window.history.replaceState(null, '', '/pair?next=/fitness');
  const go = vi.fn();
  const first = show(go);
  await screen.findByText('ABCD-EFGH');
  const { publicKey } = posts[0][1];
  first.unmount();
  server.pair = () => answer(200, { paired });
  show(go);
  await waitFor(() => expect(go).toHaveBeenCalledWith('/fitness'));
  expect(posts.filter(([name]) => name === 'pair').every(([, body]) => body.publicKey === publicKey)).toBe(true);
  expect(isPairedScreen()).toBe(true);
});

it('keeps a working pairing when the page is opened again, and asks anew only after removal', async () => {
  await pair();
  const before = saved;
  posts = [];
  const open = show(vi.fn());
  await screen.findByText('This screen is paired');
  expect(saved).toBe(before);
  open.unmount();
  server.challenge = () => answer(503);
  const offline = show(vi.fn());
  await screen.findByText(/Cannot reach/);
  expect(saved).toBe(before);
  offline.unmount();
  server.challenge = () => answer(401);
  server.pair = () => answer(200, { code: 'WXYZWXYZ' });
  show(vi.fn());
  await screen.findByText('WXYZ-WXYZ');
  expect(isPairedScreen()).toBe(false);
});

it('renews every minute, and reloads a page that started before the station was up', async () => {
  await pair();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const reload = vi.fn();
  server.challenge = () => answer(503);
  const stop = await startStation({ reload });
  server.challenge = () => answer(200, { challenge });
  vi.advanceTimersByTime(5000);
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  stop();
  const sessions = () => posts.filter(([name]) => name === 'session').length;
  const count = sessions();
  const stopAgain = await startStation({ reload });
  expect(getDeviceId()).toBe('fleet:den');
  expect(sessions()).toBe(count + 1);
  vi.advanceTimersByTime(60000);
  await vi.waitFor(() => expect(sessions()).toBe(count + 2));
  expect(reload).toHaveBeenCalledTimes(1);
  stopAgain();
  delete window.__DAYSIDE_DEVICE_ID;
});

it('goes only to a page of this site', () => {
  expect(pageAfterPairing('?next=/screen/den?x=1')).toBe('/screen/den?x=1');
  for (const next of ['//other.example/a', 'https://other.example', '/\\other.example', 'javascript:alert(1)', '']) {
    expect(pageAfterPairing('?next=' + encodeURIComponent(next)), next).toBeNull();
  }
});
