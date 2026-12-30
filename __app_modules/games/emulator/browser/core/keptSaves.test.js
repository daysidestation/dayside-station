// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmulatorCheckpointHarness, createMemoryCheckpointJournal } from '../../../../../tests/_lib/emulatorCheckpointHarness.mjs';
import { createCheckpointClient } from './checkpointClient.js';
import { createCheckpointSession } from './checkpointSession.js';
import { createKeptSaves } from './keptSaves.js';

vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info() {}, warn() {} }) }) }));

let env, client, journal, sessions, server, puts, waits;
const captured = (label) => ({ state: new Uint8Array(Buffer.from(`state-${label}`)), battery: new Uint8Array(Buffer.from(`battery-${label}`)) });
const kept = () => journal.list(env.key);
const onServer = async () => (await env.repository.read(env.key))?.snapshot.toString() ?? null;
/** `up`, `down` (no answer), or a refusal. */
const fetchImpl = async (url, options) => {
  if (options?.method === 'PUT') puts += 1;
  if (server === 'down') throw new TypeError('Failed to fetch');
  if (typeof server === 'object') return { ok: false, status: server.status, json: async () => ({ code: server.code }) };
  return env.fetchImpl(url, options);
};
function open(overrides = {}) {
  const session = createCheckpointSession({ key: env.key, saveMode: 'battery', client, journal, makeId: randomUUID, ...overrides });
  sessions.push(session);
  return session;
}
async function ready(session) {
  const point = await session.prepare();
  expect(session.confirmRestored({ status: 'ok', verified: true, provenance: point.provenance, artifactHash: point.artifactHash }).status).toBe('ok');
  return session;
}
/** A game closed while the server was down. */
async function closedWhileDown(...labels) {
  const session = await ready(open());
  server = 'down';
  for (const label of labels) expect((await session.save(captured(label))).status).toBe('deferred');
  expect(await session.kept()).toBe(true);
  session.dispose();
}
/** Each wait between two rounds runs the next step, and the last one ends the test's patience. */
const sender = (...steps) => createKeptSaves({ client, journal, pause: async (ms) => { waits.push(ms); const step = steps.shift(); if (!step) throw new Error('still waiting'); await step(); } });

beforeEach(() => {
  env = createEmulatorCheckpointHarness(); client = createCheckpointClient({ fetchImpl }); journal = createMemoryCheckpointJournal();
  sessions = []; server = 'up'; puts = 0; waits = [];
});
afterEach(() => { sessions.forEach((session) => session.dispose()); env.cleanup(); });

describe('saves kept on this screen', () => {
  it('go to the server by themselves once it answers, in the order they were played', async () => {
    await closedWhileDown('one', 'two');
    expect(await kept()).toHaveLength(2);
    await sender(() => {}, () => { server = 'up'; })();
    expect(waits).toEqual([30_000, 30_000]);
    expect(await onServer()).toBe('state-two');
    expect(await env.repository.history(env.key)).toHaveLength(2);
    expect(await kept()).toEqual([]);
  });

  it('follow the save that arrived just before them', async () => {
    let answer;
    const session = await ready(open({ client: { ...client, putCheckpoint: async (...args) => { await new Promise((resolve) => { answer = resolve; }); return client.putCheckpoint(...args); } } }));
    const first = session.save(captured('one'));
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    const arrive = answer; answer = null;
    const second = session.save(captured('two'));
    arrive();
    await first;
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    server = 'down'; answer();
    expect((await second).status).toBe('deferred');
    session.dispose();
    server = 'up';
    await sender()();
    expect(await onServer()).toBe('state-two');
    expect(await kept()).toEqual([]);
  });

  it('are taken off this screen when the server had them already', async () => {
    const session = await ready(open({ client: { ...client, putCheckpoint: async (...args) => { await client.putCheckpoint(...args); return { status: 'error', code: 'ECHECKPOINTTIMEOUT' }; } } }));
    await session.save(captured('one')); session.dispose();
    await sender()();
    expect(await kept()).toEqual([]);
    expect(await env.repository.history(env.key)).toHaveLength(1);
  });

  it('wait while the game is open, which sends its own', async () => {
    await closedWhileDown('one');
    server = 'up';
    const again = open();
    await sender(() => { expect(puts).toBe(1); again.dispose(); })();
    expect(await onServer()).toBe('state-one');
  });

  it('hold back a game that is opened until they have arrived', async () => {
    await closedWhileDown('one');
    server = 'up';
    let answer;
    const slow = { ...client, putCheckpoint: async (...args) => { await new Promise((resolve) => { answer = resolve; }); return client.putCheckpoint(...args); } };
    const sending = createKeptSaves({ client: slow, journal })();
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    let opened = false;
    const opening = open().prepare().then((point) => { opened = true; return point; });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(opened).toBe(false);
    answer();
    const point = await opening;
    await sending;
    expect(Buffer.from(point.resume.data).toString()).toBe('battery-one');
    expect(puts).toBe(2);
  });

  it('stay here, asked once, when the server refuses them', async () => {
    await closedWhileDown('one', 'two');
    server = { status: 409, code: 'game_not_sent' }; puts = 0;
    const send = sender();
    await send(); await send();
    expect(puts).toBe(1);
    expect(await kept()).toHaveLength(2);
  });

  it('stay here when a person has to choose between them', async () => {
    await closedWhileDown('one');
    const [record] = await kept();
    await journal.put({ ...record, fingerprint: undefined, captureId: randomUUID(), sessionId: randomUUID() });
    server = 'up'; puts = 0;
    await sender()();
    expect([puts, await onServer(), (await kept()).length]).toEqual([0, null, 2]);
  });

  it('are looked for once at a time, and a device that keeps nothing waits for nothing', async () => {
    const keys = vi.spyOn(journal, 'keys');
    const send = sender();
    await Promise.all([send(), send()]);
    expect(keys).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('a journal that cannot be read ends the round without an error', async () => {
    journal.keys = async () => { throw new Error('no storage'); };
    await expect(sender()()).resolves.toBeUndefined();
  });
});
