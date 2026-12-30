// @vitest-environment dayside-dom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDelivery } from './delivery.js';
import { createOutbox, PLAY_MS } from './outbox.js';
import { listItems, OLD_MS, putItem } from './outboxStore.js';
import { createSignIn } from './signIn.js';

// The outbox and its delivery, over the least of IndexedDB that they use.
let rows;
const database = { open() {
  const open = {};
  const objectStore = () => ({
    getAll: () => ({ result: [...rows.values()].map(row => structuredClone(row)) }), get: id => ({ result: structuredClone(rows.get(id)) }),
    put: row => { rows.set(row.id, structuredClone(row)); return {}; }, delete: id => { rows.delete(id); return {}; }, clear: () => { rows.clear(); return {}; },
  });
  open.result = { close() {}, transaction() { const transaction = { objectStore }; setTimeout(() => transaction.oncomplete()); return transaction; } };
  setTimeout(() => open.onsuccess());
  return open;
} };

let now, own, deliveries, remember;
const signIn = { token: () => own?.token ?? null, open: vi.fn(async ({ again } = {}) => { if (again && own) own = { ...own, token: 'fresh' }; return own; }) };
const delivery = () => createDelivery({ deliveries, signIn, remember, now: () => now });
const make = (run = delivery()) => createOutbox({ deliver: () => run.run(), person: async () => own?.user ?? null, now: () => now });
const refused = status => Object.assign(new Error('x'), { status });
const states = async () => (await listItems()).map(({ title, state }) => [title, state]);

beforeEach(() => {
  rows = new Map();
  now = 1_000_000_000_000;
  own = { token: 't', user: 'pat' };
  remember = vi.fn(async () => {});
  deliveries = { note: vi.fn(async () => null), food: vi.fn(async () => null), screen: vi.fn(async () => null) };
  signIn.open.mockClear();
  vi.stubGlobal('indexedDB', database);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('delivers what is saved and says so only once the station has it', async () => {
  expect(await make().save('note')({ text: 'Milk\nand eggs', source: null }, 'a')).toBe(null);
  expect(deliveries.note).toHaveBeenCalledWith({ text: 'Milk\nand eggs', source: null }, 'a');
  expect(await listItems()).toEqual([]);
  expect(remember).toHaveBeenCalledWith('pat');
});

it('keeps it while the station is away, and delivers in the order written, each once', async () => {
  deliveries.note.mockRejectedValue(new TypeError('Failed to fetch'));
  const run = delivery(), outbox = make(run);
  expect(await outbox.save('note')({ text: 'One' }, 'a')).toEqual({ waiting: expect.stringContaining('Kept in the outbox') });
  now += 1000;
  await outbox.save('note')({ text: 'Two' }, 'b');
  expect(await states()).toEqual([['One', 'waiting'], ['Two', 'waiting']]);
  // The first one met no station, so the second was not tried.
  expect(deliveries.note.mock.calls.map(([, id]) => id)).toEqual(['a', 'a']);
  deliveries.note.mockReset().mockResolvedValue(null);
  await Promise.all([run.run(), run.run()]);
  expect(deliveries.note.mock.calls.map(([, id]) => id)).toEqual(['a', 'b']);
  expect(await listItems()).toEqual([]);
});

it.each([500, 502, 503, 429, 408])('waits when the station answers %i', async status => {
  deliveries.note.mockRejectedValue(refused(status));
  await make().save('note')({ text: 'One' }, 'a');
  expect(await states()).toEqual([['One', 'waiting']]);
});

it('gives a refusal back to the person who is still looking at the words, and keeps one that comes later', async () => {
  deliveries.food.mockResolvedValue('No food found.');
  expect(await make().save('food')({ text: 'hello' }, 'a')).toBe('No food found.');
  expect(await listItems()).toEqual([]);
  await putItem({ id: 'b', to: 'food', entry: { text: 'hello' }, title: 'hello', at: now, person: 'pat', state: 'waiting' });
  deliveries.note.mockRejectedValue(refused(413));
  await putItem({ id: 'c', to: 'note', entry: { text: 'long' }, title: 'long', at: now, person: 'pat', state: 'waiting' });
  await delivery().run();
  expect((await listItems()).map(({ state, why }) => [state, why])).toEqual([['refused', 'No food found.'], ['refused', 'Your station did not take this (413).']]);
  deliveries.food.mockClear();
  await delivery().run();
  expect(deliveries.food).not.toHaveBeenCalled();
});

it('never delivers one person’s words as another', async () => {
  await putItem({ id: 'a', to: 'note', entry: { text: 'Mine' }, title: 'Mine', at: now, person: 'sam', state: 'waiting' });
  await delivery().run();
  expect(deliveries.note).not.toHaveBeenCalled();
  expect(await listItems()).toMatchObject([{ state: 'waiting', why: 'Waits for sam to be signed in.' }]);
});

it('without a pairing asks the station who is signed in, and waits for a sign-in when nobody is', async () => {
  own = null;
  const answer = user => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user }))));
  answer(null);
  expect(await make().save('note')({ text: 'One' }, 'a')).toEqual({ waiting: expect.stringContaining('Pair this browser') });
  expect(deliveries.note).not.toHaveBeenCalled();
  answer({ sub: 'pat' });
  await delivery().run();
  expect(deliveries.note).toHaveBeenCalledTimes(1);
});

it('signs in again once when its sign-in has ended', async () => {
  deliveries.note.mockRejectedValueOnce(refused(401));
  expect(await make().save('note')({ text: 'One' }, 'a')).toBe(null);
  expect(signIn.open).toHaveBeenCalledWith({ again: true });
  deliveries.note.mockRejectedValue(refused(401));
  await make().save('note')({ text: 'Two' }, 'b');
  expect(await states()).toEqual([['Two', 'signin']]);
});

it('starts a waiting play for two minutes and after that only when it is pressed', async () => {
  deliveries.screen.mockRejectedValue(new TypeError('Failed to fetch'));
  const run = delivery(), outbox = make(run);
  expect(await outbox.keepPlay({ url: 'https://a.test/v', target: 'tv', name: 'Office', options: { startSeconds: 40 } })).toContain('Office starts this if it is back within two minutes');
  deliveries.screen.mockReset().mockResolvedValue(null);
  now += PLAY_MS + 1;
  await run.run();
  expect(deliveries.screen).not.toHaveBeenCalled();
  const [{ id, state }] = await listItems();
  expect(state).toBe('ask');
  await run.run();
  expect(deliveries.screen).not.toHaveBeenCalled();
  await outbox.sendNow(id);
  expect(deliveries.screen).toHaveBeenCalledTimes(1);
  expect(await listItems()).toEqual([]);
});

it('is bounded in age and number, and says so', async () => {
  await putItem({ id: 'old', to: 'note', entry: { text: 'Old' }, title: 'Old', at: now - OLD_MS - 1, person: 'pat', state: 'waiting' });
  await delivery().run();
  expect(deliveries.note).not.toHaveBeenCalled();
  expect(await states()).toEqual([['Old', 'refused']]);
  for (let n = 0; n < 200; n += 1) rows.set('n' + n, { id: 'n' + n, at: n });
  expect(await make().save('note')({ text: 'More' }, 'z')).toBe('The outbox is full. Send or remove something in it first.');
});

it('trades the pairing for its owner’s sign-in without sending a cookie, and keeps it for this session only', async () => {
  const { privateKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const station = { privateKey, householdId: 'home', credentialId: 'browser.study', id: 'study' };
  vi.stubGlobal('crypto', webcrypto);
  const open = { result: { close() {}, transaction() { const t = { objectStore: () => ({ get: () => ({ result: station }) }) }; setTimeout(() => t.oncomplete()); return t; } } };
  vi.stubGlobal('indexedDB', { open: () => { setTimeout(() => open.onsuccess()); return open; } });
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    calls.push([url.split('/api/v1/')[1], init]);
    const body = url.endsWith('challenge') ? { challenge: 'dayside.station.session.v1~home~browser.study~1' } : url.endsWith('/session') ? { credential: 'dss1~x' } : { token: 'owner', user: 'pat' };
    return new Response(JSON.stringify(body));
  }));
  const kept = {};
  const memory = { get: async key => ({ [key]: kept[key] }), set: async value => { Object.assign(kept, value); } };
  const mine = createSignIn(memory);
  const [first, second] = await Promise.all([mine.open(), mine.open()]);
  expect(first).toEqual({ id: 'study', token: 'owner', user: 'pat' });
  expect(second).toBe(first);
  expect(calls.map(([path]) => path)).toEqual(['device/station/challenge', 'device/station/session', 'auth/device-session']);
  expect(JSON.parse(calls[1][1].body)).not.toHaveProperty('browser');
  expect(calls[2][1]).toMatchObject({ credentials: 'omit', headers: { Authorization: 'Bearer dss1~x', 'X-Dayside-Device': 'fleet:study' } });
  const again = createSignIn(memory);
  expect((await again.recall()).token).toBe('owner');
  expect(calls).toHaveLength(3);
});
