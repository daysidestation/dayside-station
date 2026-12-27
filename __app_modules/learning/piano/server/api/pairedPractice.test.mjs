import { WebSocketEventBus } from '../../../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { EventBusClientIngressAdapter } from '../../../../../__backend/src/1_adapters/eventbus/EventBusClientIngressAdapter.mjs';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { pianoChessFixture, pianoPrefix } from '../../../../../tests/_lib/api-contract/pianoChessFixture.mjs';
import request from 'supertest';
import { PairedPractice } from '../application/PairedPractice.mjs';
import { PairedPracticeStore } from '../adapters/PairedPracticeStore.mjs';
import { createPianoRouter } from './piano.mjs';

const a = { householdId: 'home', deviceId: 'tv', instanceId: 'page', generation: 'first', sessionId: 'pair' };
const first = { sessionId: 'pair', sequence: 1, learnerId: 'kid', studyDay: '2026-12-27',
  selection: { shelf: 'recent', page: 0, piece: 'score' }, drill: null };
const latest = { ...first, sequence: 2, drill: { scoreId: 'score', revision: 'v1', passage: 'A',
  hands: ['rh'], mode: 'cued', bpm: 80, rung: 'gold', retry: { count: 1 } } };
let root, practice, api, generation, contact, ingress;
const open = () => new PairedPractice({
  store: new PairedPracticeStore({ root }),
  current: authority => ['tv', 'den'].includes(authority.deviceId) && authority.generation === generation && authority.sessionId === 'pair',
  contactFor: () => contact, studyDay: () => first.studyDay, isLearner: id => ['kid', 'other', 'player'].includes(id),
});
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'paired-'));
  generation = 'first';
  contact = { since: 0, lastContact: 100 };
  practice = open();
  const eventBus = new WebSocketEventBus({ logger: {} });
  ingress = new EventBusClientIngressAdapter({ eventBus });
  const app = express();
  app.use(express.json(), (req, res, next) => { req.householdId = 'home'; next(); });
  app.use(createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: () => 'id',
    pairedPractice: practice, eventBus, pianoStation: async req => req.get('Cookie') === 'proof' ? { id: 'tv', householdId: 'home' } : null }));
  api = request(app);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const call = method => api[method]('/paired-practice').set({ Cookie: 'proof', 'X-Piano-Instance': 'page',
  'X-Piano-Generation': generation, 'X-Piano-Session': 'pair' });

it('older', async () => {
  await call('put').send(first).expect(204);
  await call('put').send(latest).expect(204);
  await call('put').send(first).expect(409);
  await call('delete').send({ sequence: 2 }).expect(409);
});
it('staleClear', async () => {
  await practice.save(a, first);
  await practice.save(a, latest);
  const late = call('delete');
  generation = 'next';
  await late.send({ sequence: 3 }).expect(409);
  expect((await call('get').expect(200)).body.checkpoint).toEqual(latest);
});
it('forged', async () => {
  await call('put').unset('Cookie').set('X-Dayside-Device', 'fleet:tv').send(first).expect(403);
  await call('put').send({ ...first, deviceId: 'other' }).expect(403);
  await call('put').send({ ...first, learnerId: 'unknown' }).expect(403);
});
it('restart', async () => {
  await practice.save(a, first);
  await practice.save(a, { ...latest, notes: [54], drill: { ...latest.drill, beat: 7, retry: { count: 1, grade: 0 } } });
  expect(await open().read(a)).toEqual(latest);
});
it('requires a sequenced exit before another learner and preserves the tombstone', async () => {
  await practice.save(a, first);
  await call('put').send({ ...latest, learnerId: 'other' }).expect(409);
  await call('delete').send({ sequence: 2 }).expect(204);
  expect(await open().snapshot(a)).toMatchObject({ checkpoint: null, sequence: 2 });
  await call('put').send(latest).expect(409);
  await call('put').send({ ...latest, learnerId: 'other', sequence: 3 }).expect(204);
});
it('checks the lease again after waiting for an earlier mutation', async () => {
  await practice.save(a, first);
  const earlier = practice.mutate(a, async () => { generation = 'replacement'; });
  const later = practice.save(a, latest);
  await earlier;
  await expect(later).rejects.toMatchObject({ status: 409 });
  expect(await open().read({ ...a, generation })).toEqual(first);
});
it('detects a gap strictly beyond the grant window, even across restart', async () => {
  await practice.save(a, first);
  contact = { since: 6100, lastContact: 6100 };
  expect((await open().snapshot(a)).continuous).toBe(true);
  contact = { since: 6101, lastContact: 6101 };
  expect((await open().snapshot(a)).continuous).toBe(false);
});

it('checks station grants in the mounted registered dispatcher', async () => {
  const { call, station, origin, validate } = await pianoChessFixture({ pairedPractice: practice });
  const path = pianoPrefix + '/paired-practice';
  const headers = { Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https',
    Cookie: '__Host-dayside_station=station-fixture', 'X-Piano-Generation': 'first',
    'X-Piano-Session': 'pair', 'X-Piano-Instance': 'page' };
  await call.put(path).set(headers).send({ ...first, learnerId: 'player' }).expect(204);
  validate('get', path, undefined, await call.get(path).set(headers).expect(200));
  await call.delete(path).set(headers).send({ sequence: 2 }).expect(204);
  station.grants.pop();
  await call.get(path).set(headers).expect(403);
}, 90000);

it('rejects a stale household day and a lease lost inside an asynchronous mutation', async () => {
  await call('put').send({ ...first, studyDay: '2026-12-26' }).expect(409);
  await practice.save(a, first);
  await expect(practice.mutate(a, async ({ commit }) => {
    await Promise.resolve();
    generation = 'replacement';
    commit({ checkpoint: null });
  })).rejects.toMatchObject({ status: 409 });
  expect(await open().read({ ...a, generation })).toEqual(first);
});

it('keeps an accepted mutation available to a replacement generation', async () => {
  await practice.save(a, first);
  await practice.mutate(a, ({ commit }) => commit({ pending: { attemptId: 'once' } }));
  generation = 'replacement';
  await open().mutate({ ...a, generation }, ({ state, commit }) => {
    expect(state.pending).toEqual({ attemptId: 'once' });
    commit({ pending: null, checkpoint: latest, sequence: latest.sequence });
  });
  expect(await open().read({ ...a, generation })).toEqual(latest);
});

it('allows a fresh learner when a removed learner’s checkpoint is hidden', async () => {
  await practice.save(a, first);
  practice.isLearner = id => id === 'other';
  expect(await practice.snapshot(a)).toMatchObject({ checkpoint: null, sequence: 1 });
  await call('put').send({ ...latest, learnerId: 'other' }).expect(204);
});

it('reports only an all-up signal across grants, including all arming pedals', async () => {
  const send = data => ingress.publishMidi({ source: 'piano', type: data.event === 'control_change' ? 'control' : 'note', data });
  const released = async () => (await call('get').expect(200)).body.inputReleased;
  expect(await released()).toBeNull();
  send({ event: 'note_on', note: 60, velocity: 100 });
  for (const control of [64, 66, 67]) send({ event: 'control_change', control, value: 127 });
  send({ event: 'session_start' });
  generation = 'second';
  expect(await released()).toBe(false);
  send({ event: 'note_off', note: 60 });
  for (const control of [64, 66, 67]) {
    expect(await released()).toBe(false);
    send({ event: 'control_change', control, value: 0 });
  }
  expect(await released()).toBe(true);
});
