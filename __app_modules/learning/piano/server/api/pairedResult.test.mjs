import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { pianoCoachFixture } from '../../../../../tests/_lib/pianoCoachFixture.mjs';
import { pianoChessFixture, pianoPrefix } from '../../../../../tests/_lib/api-contract/pianoChessFixture.mjs';
import { PairedPractice } from '../application/PairedPractice.mjs';
import { PairedPracticeStore } from '../adapters/PairedPracticeStore.mjs';
import { PianoLearnCoachService } from '../application/PianoLearnCoachService.mjs';
import { YamlPianoAttemptStore } from '../adapters/persistence/YamlPianoAttemptStore.mjs';
import { createPianoRouter } from './piano.mjs';

const headers = { Cookie: 'proof', 'X-Piano-Instance': 'page', 'X-Piano-Generation': 'first', 'X-Piano-Session': 'pair' };
const path = '/paired-practice/result';
const score = '/users/learner4/practice/files-test-musicxml';
let root, fixture, store, practice, api, generation, result, authority, medallionLog, attempts, warn;

function open() {
  attempts = new YamlPianoAttemptStore({ usersDir: root, clock: fixture.clock });
  const coach = new PianoLearnCoachService({ ...fixture, attemptStore: attempts, medallionLog });
  store = new PairedPracticeStore({ root });
  practice = new PairedPractice({ store, coach,
    current: a => a.generation === generation && a.sessionId === 'pair',
    contactFor: () => ({ since: 0, lastContact: 10 }), studyDay: () => '2026-10-26',
    isLearner: id => fixture.datastore.isKnownUser(id) });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.householdId = 'home';
    if (req.get('X-Test-Host')) req.roles = ['gaming-host'];
    if (req.get('Authorization')) req.user = { sub: req.get('Authorization') };
    next();
  });
  app.use(createPianoRouter({ pianoContainer: { studioDatastore: fixture.datastore }, producerRecords: {}, idFactory: () => 'id',
    pairedPractice: practice, pianoLearnCoachService: coach, pianoAttemptStore: attempts, logger: { warn },
    pairFor: id => id === 'tablet' ? null : { lead: true },
    pianoStation: req => req.get('Cookie') ? { id: req.get('Cookie') === 'proof' ? 'tv' : 'tablet', householdId: 'home' } : null }));
  api = request(app);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'paired-result-'));
  fixture = pianoCoachFixture();
  generation = 'first';
  authority = { householdId: 'home', deviceId: 'tv', instanceId: 'page', generation, sessionId: 'pair' };
  warn = vi.fn();
  medallionLog = { note: vi.fn() };
  open();
  const task = fixture.plan.tasks.find(t => t.skill === 'silver');
  const attemptId = 'attempt-one';
  const coachEvent = fixture.outcome(attemptId, { task });
  const attempt = { ...fixture.attempts.get(attemptId), verdict: { score: 1, passed: true }, activity_id: 'learn:score:silver', rubric: { id: 'onsets' } };
  result = { sequence: 1, attemptId, attempt, coachEvent };
  await practice.save(authority, { sessionId: 'pair', learnerId: 'learner4', sequence: 1, studyDay: '2026-10-26',
    selection: { piece: task.scoreId }, drill: { scoreId: task.scoreId, revision: task.fingerprint,
      passage: task.passageId, mode: task.mode, rung: task.skill, hands: task.parts, bpm: null, retry: null, task } });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function finishAfterRevocation() {
  generation = 'next';
  return (await api.post(path).set(headers).send(result)).status;
}
async function recoverAndReplay() {
  const write = store.save.bind(store);
  store.save = (key, state) => {
    if (state.sequence === 2) throw new Error('crash after credit');
    write(key, state);
  };
  await expect(practice.finish(authority, result)).rejects.toThrow('crash after credit');
  generation = 'next';
  open();
  const next = await practice.read({ ...authority, generation });
  expect(next.sequence).toBe(2);
  expect(await practice.finish({ ...authority, generation }, result)).toEqual(next);
  expect(fixture.receipts.size).toBe(1);
  return { attempts: attempts.list('learner4').length, awards: medallionLog.note.mock.calls.length,
    step: next.drill && next.drill.rung !== 'silver' ? 'next' : 'same' };
}
async function unguardedPairedWrites() {
  return Promise.all([api.post('/users/learner4/attempts'), api.post(score + '/coach'), api.put(score)]
    .map(async call => (await call.set('Cookie', 'proof').send(result.attempt)).status));
}
it('late', async () => { expect(await finishAfterRevocation()).toBe(409);
  expect(warn).toHaveBeenCalledWith('piano.paired-practice.rejected', expect.objectContaining({ attemptId: 'attempt-one', reason: expect.any(String) }));
});
it('retryAfterCrash', async () => { expect(await recoverAndReplay()).toMatchObject({ attempts: 1, awards: 1, step: 'next' }); });
it('bypass', async () => { expect(await unguardedPairedWrites()).toEqual([403, 403, 403]); });
it('recovers on successor read even when the attempt was never written', async () => {
  attempts.save = () => { throw new Error('crash after acceptance'); };
  await expect(practice.finish(authority, result)).rejects.toThrow('crash after acceptance');
  generation = 'next';
  open();
  expect((await practice.snapshot({ ...authority, generation })).checkpoint.sequence).toBe(2);
  expect(attempts.list('learner4')).toHaveLength(1);
  expect(medallionLog.note).toHaveBeenCalledTimes(1);
});
it('rejects stale sequences, wrong profiles and malformed tasks before acceptance', async () => {
  await api.post(path).set(headers).send({ ...result, sequence: 0 }).expect(409);
  await api.post(path).set(headers).set('Authorization', 'learner5').send(result).expect(403);
  result.coachEvent.event.task.range.start = -1;
  await api.post(path).set(headers).send(result).expect(400);
  expect(store.load('pair').pending).toBeFalsy();
  expect(attempts.list('learner4')).toHaveLength(0);
});
it('requires the combined path for paired Learn outcomes', async () => {
  await api.post('/users/learner4/attempts').set(headers).send(result.attempt).expect(403);
  await api.post(score + '/coach').set(headers).send(result.coachEvent).expect(403);
  await api.put(score).set(headers).send({}).expect(200);
  await api.put(score).set('Cookie', 'tablet').send({}).expect(200);
  await api.put(score).set('Authorization', 'learner4').send({}).expect(200);
  await api.put(score).set('X-Dayside-Device', 'fleet:tablet').send({}).expect(403);
});
it('accepts an authorized station through registered dispatch and enforces its piano grant', async () => {
  const { call, station, origin, validate } = await pianoChessFixture({ pairedPractice: practice });
  const url = pianoPrefix + path;
  const proof = { ...headers, Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https',
    Cookie: '__Host-dayside_station=station-fixture' };
  validate('post', url, result, await call.post(url).set(proof).send(result).expect(200));
  station.grants.pop();
  await call.post(url).set(proof).send(result).expect(403);
}, 90000);
it('rechecks the generation after projection and before durable acceptance', async () => {
  practice.contactFor = () => { generation = 'replacement'; return null; };
  await api.post(path).set(headers).send(result).expect(409);
  expect(store.load('pair').pending).toBeFalsy();
  expect(attempts.list('learner4')).toHaveLength(0);
  expect(fixture.receipts.size).toBe(0);
});
it('blocks a snapshot until credit is durable', async () => {
  medallionLog.note.mockImplementation(() => { throw new Error('offline'); });
  await expect(practice.finish(authority, result)).rejects.toMatchObject({ status: 503 });
  open();
  await expect(practice.read(authority)).rejects.toMatchObject({ status: 503 });
  medallionLog.note.mockReset();
  expect((await practice.read(authority)).sequence).toBe(2);
  expect(medallionLog.note).toHaveBeenCalledTimes(1);
  expect(attempts.list('learner4')).toHaveLength(1);
});
it('accepts concurrent duplicates once and rejects conflicting replays', async () => {
  const post = body => api.post(path).set(headers).send(body);
  const [one, two] = await Promise.all([post(result).expect(200), post(result).expect(200)]);
  expect(one.body).toEqual(two.body);
  expect(one.body.sequence).toBe(2);
  expect(medallionLog.note).toHaveBeenCalledTimes(1);
  await post({ ...result, attempt: { ...result.attempt, score: 0 } }).expect(409);
});
it('retains personal practice and the host guest challenge policy', async () => {
  const url = '/users/learner4/attempts';
  await api.post(url).set('Authorization', 'learner5').send(result.attempt).expect(403);
  await api.post(url).set('Authorization', 'learner4').send(result.attempt).expect(201);
  const challenge = { attempt_id: 'challenge', purpose: 'challenge', challenge_id: 'one',
    context: { surface: 'piano-challenge' }, status: 'aborted' };
  await api.post('/users/guest/attempts').set('X-Test-Host', 'yes').send(challenge).expect(201);
  await api.post('/users/guest/attempts').send(challenge).expect(401);
});
it('replays the immutable attempt when interrupted before coaching persistence', async () => {
  const savePending = fixture.receiptStore.savePending;
  fixture.receiptStore.savePending = () => { throw new Error('interrupted'); };
  await expect(practice.finish(authority, result)).rejects.toThrow('interrupted');
  expect(attempts.list('learner4')).toHaveLength(1);
  fixture.receiptStore.savePending = savePending;
  open();
  expect((await practice.read(authority)).sequence).toBe(2);
  expect(medallionLog.note).toHaveBeenCalledTimes(1);
  expect(attempts.list('learner4')).toHaveLength(1);
});
it('requires learner confirmation before a replacement can resume on a new study day', async () => {
  const initial = await practice.read(authority);
  const saved = await api.post(path).set(headers).send(result).expect(200);
  generation = 'replacement';
  const replacement = { ...headers, 'X-Piano-Generation': generation, 'X-Piano-Instance': 'new-page' };
  const studyDay = '2026-10-27';
  practice.studyDay = () => studyDay;
  await api.post(path).set(replacement).send(result).expect(409);
  const snapshot = await api.get('/paired-practice').set(replacement).expect(200);
  expect(snapshot.body).toMatchObject({ studyDay, checkpoint: saved.body });
  expect(medallionLog.note).toHaveBeenCalledTimes(1);

  const sequence = saved.body.sequence + 1;
  await api.put('/paired-practice').set(replacement).send({ ...initial, sequence, studyDay }).expect(204);
  await api.post(path).set(replacement).send(result).expect(409);
  const fresh = structuredClone(result);
  fresh.sequence = sequence;
  fresh.attemptId = fresh.attempt.attempt_id = fresh.coachEvent.event.id = 'fresh-attempt';
  await api.post(path).set(replacement).send(fresh).expect(200);
  expect(attempts.list('learner4')).toHaveLength(2);
});

it.each([false, true])('restores the missed hand before Continue, already Silver %s', async silver => {
  if (silver) await practice.finish(authority, result);
  const checkpoint = await practice.read(authority);
  const task = fixture.plan.tasks.find(item => item.skill === 'right');
  const drill = { ...checkpoint.drill, task, hands: task.parts, rung: task.skill, mode: task.mode, retry: { count: 1 } };
  await practice.save(authority, { ...checkpoint, sequence: checkpoint.sequence + 1, drill });
  const attemptId = 'miss-one';
  const coachEvent = fixture.outcome(attemptId, { task });
  const attempt = { ...fixture.attempts.get(attemptId), score: 0, verdict: { score: 0, passed: false },
    criteria: { completeness: 0, cleanliness: 0, placement: 0 },
    diagnostics: { expected_notes: 10, matched_notes: 1, wrong_notes: 1, missed_notes: 9 },
    activity_id: 'learn:score:right', rubric: { id: 'onsets' } };
  // Lose the page as soon as the acceptance is journalled.
  attempts.save = () => { throw new Error('power off'); };
  await expect(practice.finish(authority, { sequence: checkpoint.sequence + 1, attemptId, attempt, coachEvent })).rejects.toThrow('power off');
  generation = 'replacement';
  open();
  const recovered = await practice.read({ ...authority, generation });
  expect(recovered).toMatchObject({ sequence: checkpoint.sequence + 2, drill: { task: { key: task.key }, retry: { count: 2 } } });
  expect(attempts.list('learner4')).toHaveLength(silver ? 2 : 1);
});

it('accepts an equivalent replay with reordered fields', async () => {
  const saved = await practice.finish(authority, result);
  const attempt = Object.fromEntries(Object.entries(result.attempt).reverse());
  expect(await practice.finish(authority, { ...result, attempt })).toEqual(saved);
  expect(medallionLog.note).toHaveBeenCalledTimes(1);
});

it('transfers the smaller practice offered after a second miss', async () => {
  let checkpoint = await practice.read(authority);
  const task = fixture.plan.tasks.find(item => item.skill === 'right');
  const drill = { ...checkpoint.drill, task, hands: task.parts, rung: task.skill, mode: task.mode };
  await practice.save(authority, { ...checkpoint, sequence: 2, drill });
  for (const sequence of [2, 3]) {
    const attemptId = 'shorten-' + sequence;
    const coachEvent = fixture.outcome(attemptId, { task });
    const attempt = { ...fixture.attempts.get(attemptId), score: 0.5, verdict: { score: 0.5, passed: false },
      criteria: { completeness: 0.5, cleanliness: 1, placement: 1 },
      diagnostics: { expected_notes: 10, matched_notes: 5, wrong_notes: 0, missed_notes: 5 },
      activity_id: 'learn:score:right', rubric: { id: 'onsets' } };
    await practice.finish(authority, { sequence, attemptId, attempt, coachEvent });
  }
  generation = 'next';
  checkpoint = await practice.read({ ...authority, generation });
  expect(checkpoint.drill).toMatchObject({ task: { parent: { key: task.key }, range: { start: 0, end: 1 } }, retry: { count: 0 } });
});
