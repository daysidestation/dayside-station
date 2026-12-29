import { expect, it, vi } from 'vitest';
import { createPianoInstruction } from '../composition/instruction.mjs';
import { accepts, evaluate } from '../domain/instruction.mjs';
import { eventsFor } from '../../portable/music/instruction.mjs';

const id = 'files:docs/sheet-music/studies/exercise.musicxml';
const revision = 'b'.repeat(64);
const xml = '<score-partwise><part id="one">' + Array.from({ length: 24 }, (_, i) =>
  '<measure number="' + (i + 1) + '"><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure>'
).join('') + '</part></score-partwise>';
const student = midi => ({ source: 'student', midi });
const scale = [60, 62, 64, 65, 67, 69, 71, 72].map(student);
const check = notes => ({ type: 'check', notes });
const actors = { participantId: 'sam', actorId: 'adult', endpointId: 'one' };

async function fixture(passage = false) {
  const bank = new Map();
  const store = {
    save: vi.fn((user_id, body) => {
      bank.set(body.attempt_id, { ...body, user_id });
      return bank.get(body.attempt_id);
    }),
    get: (user, key) => bank.get(key),
  };
  const reader = { read: vi.fn(async () => ({ xml, contentSha256: revision })) };
  const { activities } = createPianoInstruction({ householdId: 'house', pianoAttemptStore: store,
    pianoScoreReader: reader, sheetMusicAdminService: { scoreFiles: async () => [{ id }] } });
  const name = passage ? 'piano.passage' : 'piano.exercise';
  const provider = activities.get(name);
  const config = { material: passage ? { owner: 'piano', id, revision: revision + ':12-24' }
    : { owner: 'piano', id: 'scale-C', revision: '1' } };
  const snapshot = { sessionId: 'session', assignmentId: 'run:step:1', slotId: 'drill', stepKey: 'one', activityRevision: 1,
    config, provider: name, ...await provider.preflight(config) };
  const handle = provider.open(snapshot, actors);
  let n = 0;
  const send = (input, action = 'activity') => provider.dispatch(handle, { action, input, idempotencyKey: 'session:' + ++n,
    current: () => true, expectedRevision: handle.snapshot.providerRevision });
  return { handle, snapshot, provider, send, store, bank, reader };
}

it('grades untimed pitches using the native criteria and rejects untrusted source or verdict fields', () => {
  const events = eventsFor({ scale: 'C' });
  expect(evaluate(events, scale).verdict.passed).toBe(true);
  const compact = { type: 'check', source: 'student', notes: scale.map(note => note.midi) };
  expect(accepts(compact)).toBe(true);
  expect(evaluate(events, compact.notes)).toEqual(evaluate(events, scale));
  expect(accepts({ ...compact, source: 'teacher' })).toBe(false);
  expect(accepts({ ...compact, source: 'playback' })).toBe(false);
  expect(evaluate(events, [student(42)]).verdict.passed).toBe(false);
  for (const value of [check([]), check([student(-1)]), check([student(128)]), check([student('60')]),
    check([...scale, { midi: 62, source: 'teacher' }]), check([{ midi: 67, source: 'playback' }]),
    { ...check(scale), passed: true }, { type: 'demo', notes: scale }, { type: 'video', url: 'outside' }]) {
    expect(accepts(value)).toBe(false);
  }
});

it('runs two scales, holds for a decision, recovers a lost acknowledgment and never persists raw notes', async () => {
  const { provider, handle, send, store, bank } = await fixture();
  await send(undefined, 'start');
  const before = handle.snapshot;
  const one = await send(check(scale));
  expect(await provider.reconcile('session:2', before, actors, () => true)).toEqual(one);
  expect(await provider.project(handle.snapshot, actors)).toMatchObject({ stage: 'decision', attempts: 1, result: { passed: true } });
  expect((await send(check(scale))).status).toBe('conflict');
  await send(undefined, 'repeat');
  const two = await send(check(scale));
  expect(one.receiptId).not.toBe(two.receiptId);
  expect(store.save).toHaveBeenCalledTimes(2);
  expect(await provider.lookupOutcome(two, actors)).toMatchObject({ participantId: 'sam', status: 'passed', key: before.assignmentId });
  expect(await provider.lookupOutcome(two, { participantId: 'other' })).toBeNull();
  expect(JSON.stringify([...bank.values()])).not.toMatch(/midi":|"notes"/);
  expect(await provider.project(handle.snapshot, actors)).toMatchObject({ attempts: 2 });
  provider.close(handle);
  expect((await send(undefined, 'repeat')).status).toBe('conflict');
});

it('resumes the pinned passage and backing stage without admitting teacher or playback attempts', async () => {
  const { provider, handle, send, store, reader } = await fixture(true);
  await send(undefined, 'start');
  for (const type of ['demo', 'playback', 'video']) {
    await send({ type });
    expect((await send(check(scale))).status).toBe('conflict');
  }
  await send({ type: 'backing' });
  expect(await provider.project(handle.snapshot, actors)).toMatchObject({ stage: 'backing', passage: '12-24', attempts: 0 });
  reader.read.mockResolvedValueOnce({ xml, contentSha256: 'c'.repeat(64) });
  expect((await send(check(scale))).status).toBe('conflict');
  expect(store.save).not.toHaveBeenCalled();
  await send(check(Array.from({ length: 13 }, () => student(60))));
  expect(await provider.project(handle.snapshot, actors)).toMatchObject({ stage: 'decision', passage: '12-24',
    result: { passed: true, matched: 13, expected: 13 } });
});

it('rechecks authority after preparing the material and before saving', async () => {
  const { provider, handle, store } = await fixture();
  const result = await provider.dispatch(handle, { action: 'activity', input: check(scale),
    idempotencyKey: 'revoked', current: () => true, authorized: async () => false });
  expect(result.status).toBe('denied');
  expect(store.save).not.toHaveBeenCalled();
});

it.each([
  ['meter', 3, 2], ['divisions', 4, 1], ['both', 3, 1],
])('keeps every repeated note across changing timing (%s)', (_, beats, divisions) => {
  const bar = (count, ticks, attrs = true) => '<measure>' + (attrs
    ? '<attributes><divisions>' + ticks + '</divisions><time><beats>' + count + '</beats><beat-type>4</beat-type></time></attributes>'
    : '') + ('<note><pitch><step>C</step><octave>4</octave></pitch><duration>' + ticks + '</duration></note>').repeat(count) + '</measure>';
  const score = '<score-partwise><part>' + bar(beats, divisions) + bar(4, 2) + bar(4, 2, false) + '</part></score-partwise>';
  const events = eventsFor({ passage: '1-3' }, score);
  const presses = Array.from({ length: beats + 8 }, () => student(60));
  expect(events.map(event => event.onsetQuarter)).toEqual(presses.map((_, i) => i));
  expect(events.every(event => event.notes[0].durationQuarters === 1)).toBe(true);
  expect(evaluate(events, presses.slice(1)).verdict.passed).toBe(false);
  expect(evaluate(events, presses).verdict.passed).toBe(true);
  expect(eventsFor({ passage: '2-3' }, score).map(event => event.onsetQuarter)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

it('refuses unsupported mid-bar timing changes at preflight', async () => {
  const { provider, reader, snapshot } = await fixture(true);
  const changed = xml.replace('</note></measure></part>', '</note><attributes><divisions>8</divisions></attributes></measure></part>');
  reader.read.mockResolvedValue({ xml: changed, contentSha256: revision });
  expect(await provider.preflight(snapshot.config)).toBeNull();
});
