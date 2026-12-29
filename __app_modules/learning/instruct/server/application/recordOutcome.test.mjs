import { expect, it, vi } from 'vitest';
import { createRun, editRun, expectRevision, freeze, schedule } from '../domain/Occurrence.mjs';

const now = Date.parse('2026-11-20T12:00Z');
const identity = {
  householdId: 'home', actor: { kind: 'account', id: 'adult' },
  membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] },
  session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: now + 86400000 }],
};
const ctx = { identity, householdId: 'home' };
const provider = 'instruct.prompt';
const slotId = 'piece';
const cursorKey = 'lesson:piece';
const term = { calendar: { kind: 'weekly', timezone: 'UTC', rollover: '03:00', meeting_day: 'sunday' },
  range: { from: '2026-11-01', count: 5 } };
const key = 'run:2026-11-01:1';
const second = 'run:2026-11-08:1';
const third = 'run:2026-11-15:1';

async function fixture(options = {}) {
  const { RecordOutcome } = await import('./recordOutcome.mjs');
  const program = { id: 'lesson', revision: 1, title: 'Music', activities: [
    { slotId, provider, selection: 'next', progression: 'mastery',
      config: { instructions: 'Piece A' }, alternatives: [{ instructions: 'Piece B' }], ...options },
  ] };
  const make = (runId, participantId) => createRun({ runId, participantId, now, term, program });
  let run = make('run', 'sam');
  run = editRun(run, { key, scope: 'one', edit: { key, absent: true } }, now);
  run = editRun(run, { key, scope: 'makeup', edit: { key, move: '2026-11-19' } }, now);
  for (const id of [second, third, key]) run = { ...freeze(run, id, 'adult', now), revision: run.revision + 1 };
  const runs = new Map([['run', run], ['other', make('other', 'alex')]]);
  const store = {
    read: async id => structuredClone(runs.get(id)),
    list: async () => structuredClone([...runs.values()]),
    compareAndSwap: vi.fn(async (id, expected, next) => {
      expectRevision(runs.get(id), expected);
      runs.set(id, structuredClone(next));
    }),
  };
  const iam = { accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) }, current: () => true };
  const school = { learners: async () => [{ id: 'sam' }, { id: 'alex' }] };
  const results = new Map();
  const lookupOutcome = vi.fn(async ({ receiptId }) => results.get(receiptId));
  const restart = () => new RecordOutcome({ store, iam, school, householdId: 'home', clock: () => now, lookupOutcome,
    manualProviders: new Set([provider]) });
  const service = restart();
  function result(receiptId, id = second, changes = {}) {
    results.set(receiptId, { receiptId, attemptId: receiptId, provider, participantId: 'sam', activityRevision: 1,
      runId: 'run', slotId, key: id, source: 'participant', eligible: true,
      stepKey: run.frozen[id].rows[0].stepKey, status: 'passed', ...changes });
    return { provider, receiptId };
  }
  const record = receipt => service.recordOutcome(ctx, receipt, run.revision);
  const cursor = (id = 'run') => runs.get(id).cursors[cursorKey] ?? { position: 0 };
  return { record, result, cursor, runs, restart, service, store, iam, lookupOutcome, run };
}

it('delayed success cannot skip the next piece', async () => {
  const { record, result, cursor, runs, restart, run } = await fixture();
  const newer = result('newer', third);
  const accepted = await record(newer);
  expect((await record(result('older'))).credit).toBe(false);
  const afterTwoPasses = cursor();
  const credit = await record(result('makeup', key));
  const afterLateMakeup = cursor();
  const otherLearner = cursor('other');
  const missing = await record(result('missing', second, { status: 'missing' }));
  expect(afterTwoPasses.position).toBe(1);
  expect(afterLateMakeup.position).toBe(1);
  expect(otherLearner.position).toBe(0);
  expect(missing.action).toBe('review');
  expect(credit).toMatchObject({ action: 'hold', credit: false, satisfied: true, stepKey: cursorKey + ':0' });
  expect(await restart().recordOutcome(ctx, newer, run.revision)).toEqual(accepted);
  expect(await record(result('correction', third, { attemptId: 'newer', status: 'failed', supersedes: 'newer' })))
    .toMatchObject({ action: 'review', reason: 'regrade', position: 1 });
  const saved = runs.get('run');
  expect(saved.decisions).toHaveLength(5);
  expect(saved.decisions.filter(row => row.credit)).toHaveLength(1);
  expect(saved.decisions.filter(row => row.action === 'advance')).toEqual([accepted]);
  expect(saved.frozen).toEqual(run.frozen);
  expect(schedule(saved, now + 86400000 * 7).at(-2).rows[0].config.instructions).toBe('Piece B');
});

it('rechecks the frozen step after a race and commits each receipt once', async () => {
  const { result, record, runs, store } = await fixture();
  const a = result('a'), b = result('b', third);
  const responses = await Promise.all([record(a), record(b), record(a)]);
  expect(responses[0]).toEqual(responses[2]);
  expect(runs.get('run').decisions).toHaveLength(2);
  expect(runs.get('run').decisions.map(row => row.action)).toEqual(['advance', 'hold']);
  expect(store.compareAndSwap.mock.calls.length).toBeGreaterThan(2);
});

it('accepts a corrected passing result only after review and preserves both judgments', async () => {
  const { result, record, cursor, service, runs } = await fixture();
  await record(result('first', second, { status: 'failed' }));
  const correction = await record(result('next', second, { supersedes: 'first', attemptId: 'first' }));
  expect(correction.action).toBe('review');
  expect(cursor().position).toBe(0);
  const bound = service.bind(ctx);
  const item = (await bound.list()).find(row => row.key === second);
  expect(item.actions).toContain('accept');
  const input = { runId: 'run', key: second, slotId, stepKey: item.stepKey, action: 'accept', expectedRevision: item.revision };
  expect((await bound.resolve(input)).action).toBe('advance');
  expect((await bound.resolve(input)).action).toBe('advance');
  expect(runs.get('run').decisions).toHaveLength(3);
  expect(cursor().position).toBe(1);
});

it('enforces administrator, household, native lookup, learner, actor, revision and step attribution', async () => {
  const { result, service, record, iam, lookupOutcome, store } = await fixture();
  const ref = result('attempt');
  await expect(service.recordOutcome({ ...ctx, householdId: 'other' }, ref, 4)).rejects.toThrow(/denied/);
  await expect(record({ ...ref, status: 'passed' })).rejects.toThrow();
  expect(lookupOutcome).not.toHaveBeenCalled();
  for (const changes of [{ participantId: 'alex' }, { source: 'instructor' }, { source: 'playback' }, { eligible: false },
    { provider: 'other' }, { activityRevision: 2 }, { stepKey: 'next' }, { key: 'missing' }, { slotId: 'missing' }]) {
    await expect(record(result('attempt', second, changes))).rejects.toThrow();
  }
  iam.current = () => false;
  await expect(record(ref)).rejects.toThrow(/denied/);
  await expect(service.bind(ctx).list()).rejects.toThrow(/denied/);
  expect(store.compareAndSwap).not.toHaveBeenCalled();
});

it('rejects forged mastery, stale reviews and reused receipt or attempt IDs', async () => {
  const { run, result, record, service, cursor } = await fixture();
  const review = service.bind(ctx);
  const input = { runId: 'run', key: second, slotId, stepKey: cursorKey + ':0', expectedRevision: run.revision };
  for (const action of ['advance', 'complete', 'accept', 'elapsed']) {
    await expect(review.resolve({ ...input, action })).rejects.toThrow();
  }
  await record(result('attempt', second, { status: 'disputed' }));
  await expect(review.resolve({ ...input, action: 'hold' })).rejects.toThrow(/changed/);
  await expect(record(result('attempt'))).rejects.toThrow();
  await expect(record(result('duplicate', second, { attemptId: 'attempt' }))).rejects.toThrow();
  expect(cursor().position).toBe(0);
});

it('bounds adaptive retry across repeated lessons and deduplicates a failed attempt', async () => {
  const { result, record } = await fixture({ retry: { maxAttempts: 2, fallback: 'review' } });
  const failed = result('one', second, { status: 'failed' });
  expect((await record(failed)).action).toBe('branch');
  expect((await record(failed)).reason).toBe('retry');
  expect(await record(result('two', third, { status: 'failed' }))).toMatchObject({ action: 'review', reason: 'limit' });
});

it.each([['attendance', 'attended', true], ['completion', 'complete', true], ['instructor', 'advance', false],
  ['calendar', 'elapsed', false]])('resolves %s through the allowed review action only', async (progression, action, credit) => {
  const { service, run, cursor, runs } = await fixture({ progression });
  const bound = service.bind(ctx);
  const item = (await bound.list()).find(row => row.key === second);
  const input = { runId: 'run', key: second, slotId, stepKey: item.stepKey, expectedRevision: run.revision, action };
  const receipt = await bound.resolve(input);
  expect(receipt).toMatchObject({ action: 'advance', credit, actorId: 'adult' });
  expect(cursor().position).toBe(1);
  expect(runs.get('run').completedKeys).toContain(second);
  if (progression === 'attendance') {
    const makeup = await bound.resolve({ ...input, key, stepKey: run.frozen[key].rows[0].stepKey, expectedRevision: receipt.revision });
    expect(makeup).toMatchObject({ action: 'hold', credit: true, position: 1 });
  }
});

it('keeps a regrade visible through later evidence until reviewed and preserves completed work', async () => {
  const { record, service, runs, result } = await fixture();
  const bound = service.bind(ctx);
  await record(result('first'));
  await record(result('correction', second, { attemptId: 'first', status: 'failed', supersedes: 'first' }));
  await record(result('later'));
  const review = (await bound.list()).find(item => item.key === second);
  expect(review).toMatchObject({ reason: 'regrade', actions: ['acknowledge'] });
  await bound.resolve({ runId: 'run', key: second, slotId, stepKey: review.stepKey, expectedRevision: review.revision, action: 'acknowledge' });
  expect((await bound.list()).some(item => item.key === second)).toBe(false);
  expect(runs.get('run').completedKeys).toContain(second);
  expect(runs.get('run').decisions.at(-1).reviewed).toBe(6);
});

it('does not offer human confirmation for work owned by a native provider', async () => {
  const { service } = await fixture({ provider: 'school.lesson', progression: 'completion' });
  const bound = service.bind(ctx);
  const [item] = await bound.list();
  expect(item.actions).toEqual(['missing']);
  await expect(bound.resolve({ runId: 'run', key: item.key, slotId, stepKey: item.stepKey,
    action: 'complete', expectedRevision: item.revision })).rejects.toThrow(/unavailable/);
});

it('blocks the write when a grant expires while the provider is confirming a receipt', async () => {
  const { iam, lookupOutcome, store, result, record } = await fixture();
  const prior = lookupOutcome.getMockImplementation();
  lookupOutcome.mockImplementation(async ref => {
    iam.current = () => false;
    return prior(ref);
  });
  await expect(record(result('one'))).rejects.toThrow(/denied/);
  expect(store.compareAndSwap).not.toHaveBeenCalled();
});

it('offers only the earned successor in an open repeat and preserves original attempt attribution', async () => {
  const { adjust, validateRun } = await import('../domain/Occurrence.mjs');
  const { replay } = await import('../domain/Progression.mjs');
  const { result, record, runs, run, service } = await fixture({ alternatives: [
    { instructions: 'Piece B' }, { instructions: 'Piece C' },
  ] });
  const input = { key: third, slotId, input: 1 };
  const before = result('first', third, { status: 'failed' });
  const failed = await record(before);
  expect(() => adjust(runs.get('run'), input, 'adult', now)).toThrow();
  await record(result('late', second));
  const advanced = runs.get('run');
  const entry = value => schedule(value, now).find(item => item.key === third);
  expect(entry(advanced).rows[0]).toMatchObject({ selection: 0, successor: 1 });
  expect(() => adjust(advanced, { ...input, input: 2 }, 'adult', now)).toThrow();
  const changed = { ...adjust(advanced, input, 'adult', now), revision: advanced.revision + 1 };
  runs.set('run', changed);
  const stepKey = cursorKey + ':1';
  expect(changed.frozen[third]).toEqual(run.frozen[third]);
  expect(changed.adjustments).toMatchObject([{ ...input, actorId: 'adult', stepKey, cursorRevision: 1, revision: 7 }]);
  expect(entry(changed).rows[0]).toMatchObject({ selection: 1, reason: 'adjusted', stepKey });
  expect(() => adjust(changed, input, 'adult', now)).toThrow();
  const tampered = structuredClone(changed);
  tampered.adjustments[0].stepKey = cursorKey + ':2';
  expect(() => validateRun(tampered)).toThrow();
  expect(await record(before)).toEqual(failed);
  const old = await record(result('old', third));
  expect(old).toMatchObject({ action: 'hold', position: 1, credit: false, stepKey: cursorKey + ':0' });
  expect(entry(runs.get('run')).state).toBe('launched');
  const active = (await service.bind(ctx).list()).find(item => item.key === third);
  expect(active).toMatchObject({ stepKey, activity: 'Piece B', reason: 'waiting' });
  const successor = result('new', third, { stepKey });
  await expect(record(successor)).rejects.toThrow();
  expect(await service.recordOutcome(ctx, successor, changed.revision)).toMatchObject({ credit: true, position: 2 });
  const saved = runs.get('run');
  expect(entry(saved).state).toBe('completed');
  validateRun(saved);
  expect(replay(saved).decisions).toEqual(saved.decisions);
});

it('limits participant receipt access to verified evidence for the signed-in assignment', async () => {
  const f = await fixture();
  const allowed = ['admin.enter', 'instruct.enter', 'instruct.assignments.read', 'instruct.sessions.write', 'instruct.observe.read', 'instruct.direct.write'];
  f.iam.accessService.authorize = async (_, action) => ({
    policyRevision: 1, effect: allowed.includes(action) ? 'allow' : 'deny',
  });
  const participant = { ...ctx, participantId: 'sam', assignmentId: second,
    identity: { ...identity, membership: { ...identity.membership, storageKey: 'sam' } } };
  const record = (receipt, who = participant) => f.service.recordOutcome(who, receipt, f.run.revision);
  const denied = { code: 'instruct_denied' };
  await expect(f.service.bind(participant).list()).rejects.toMatchObject(denied);
  await expect(f.service.bind(participant).resolve({ runId: 'run' })).rejects.toMatchObject(denied);
  await expect(record(f.result('other', third))).rejects.toMatchObject(denied);
  await expect(record(f.result('unrelated', second, { participantId: 'alex' }))).rejects.toMatchObject(denied);
  await expect(record(f.result('wrong'), { ...participant, participantId: 'alex' })).rejects.toMatchObject(denied);
  await expect(record(f.result('guest'), { ...participant,
    identity: { ...participant.identity, membership: { ...participant.identity.membership, roles: ['member'] } },
  })).rejects.toMatchObject(denied);
  expect(f.store.compareAndSwap).not.toHaveBeenCalled();
  expect((await record(f.result('own'))).credit).toBe(true);
  expect(f.store.compareAndSwap).toHaveBeenCalledOnce();
});
