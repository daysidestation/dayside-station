import { expect, it, vi } from 'vitest';
import { Sessions } from '../session.mjs';
import { RecordOutcome } from '../recordOutcome.mjs';
import { createRun, freeze } from '../../domain/Occurrence.mjs';

async function lesson(name = 'piano.exercise') {
  let id = 0, stored, allowed = true;
  const now = Date.parse('2026-11-01T15:00Z');
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'adult' }, session: { id: 'sid' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: now + 86400000 }],
    membership: { personId: 'adult', householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] } };
  const ctx = { householdId: 'home', identity, endpointId: 'first' };
  const local = { ...ctx, endpointId: 'second' };
  const assignmentId = 'run:2026-11-01:1', slotId = 'exercise';
  const plan = { id: 'lesson', revision: 1, title: 'Practice', activities: [
    { slotId, provider: name, config: { material: { owner: name.split('.')[0], id: 'practice', revision: '1' } } },
  ] };
  const term = { calendar: { kind: 'weekly', timezone: 'UTC', rollover: '03:00', meeting_day: 'sunday' },
    range: { from: '2026-11-01', count: 2 } };
  const original = createRun({ runId: 'run', participantId: 'sam', program: plan, now, term });
  let run = { ...freeze(original, assignmentId, 'adult', now), revision: 2 };
  const { stepKey } = run.frozen[assignmentId].rows[0];
  const receipt = { status: 'accepted', receiptId: 'saved', attemptId: 'attempt', resumeRef: 'after', revision: 2 };
  const lookupOutcome = vi.fn(async () => ({ provider: name, key: assignmentId, runId: 'run', participantId: 'sam',
    slotId, stepKey, activityRevision: 1, receiptId: 'saved', attemptId: 'attempt', eligible: true, source: 'participant', status: 'completed' }));
  const compareAndSwap = vi.fn(async (_id, revision, next) => {
    expect(revision).toBe(run.revision);
    run = next;
  });
  const outcomes = new RecordOutcome({ householdId: 'home', clock: () => now, school: { learners: async () => [{ id: 'sam' }] },
    iam: { accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) }, current: () => allowed },
    store: { read: async () => structuredClone(run), compareAndSwap }, lookupOutcome });
  const provider = { validate: () => true, accepts: () => true,
    open: vi.fn(snapshot => ({ snapshot })), close: vi.fn(),
    dispatch: vi.fn(async () => ({ status: 'accepted', revision: 1, resumeRef: 'before' })),
    reconcile: vi.fn(async () => receipt) };
  const store = { read: async () => structuredClone(stored), save: vi.fn(async (next, previous, permitted) => {
    expect(previous).toEqual(stored);
    if (permitted && !await permitted()) return false;
    stored = structuredClone(next);
  }) };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const deps = { providers: new Map([[name, provider]]), newId: () => 'id-' + ++id,
    store, logger, schedule: () => () => {}, clock: () => now, authorize: async () => allowed,
    recordOutcome: outcomes.recordOutcome.bind(outcomes),
    enrollment: { bind: () => ({ prepare: async () => ({ participantId: 'sam', plan, steps: [{ slotId, stepKey }] }),
      launch: async () => ({ launchRevision: 2 }) }) } };
  const sessions = new Sessions(deps);
  const { sessionId } = await sessions.openSession(ctx, { mode: 'supervised', assignmentId, expectedRevision: 2 });
  const { generation } = await sessions.acquire(ctx, sessionId);
  const start = { sessionId, generation, action: 'start', sequence: 1, revision: 1, id: 'start' };
  await sessions.direct(ctx, start);
  const save = { ...start, action: 'activity', input: { private: 'raw-midi' }, sequence: 2, revision: 2, id: 'save' };
  const lose = async () => {
    provider.dispatch.mockRejectedValueOnce(new Error('lost reply'));
    await expect(sessions.direct(ctx, save)).rejects.toThrow('lost reply');
  };
  return { sessions, sessionId, ctx, local, save, lose, provider, receipt, compareAndSwap, outcomes, lookupOutcome, logger,
    restart: () => new Sessions(deps), store, revoke: () => { allowed = false; } };
}

it.each(['school.lesson', 'piano.exercise', 'fitness.workout'])('acknowledgment lost after save · %s', async name => {
  const { sessions, sessionId, ctx, local, save, provider, compareAndSwap, logger, store } = await lesson(name);
  const lost = Promise.withResolvers();
  provider.dispatch.mockReturnValueOnce(lost.promise);
  const writing = sessions.direct(ctx, save);
  await vi.waitFor(() => expect(provider.dispatch).toHaveBeenCalledTimes(2));
  const queued = sessions.direct(ctx, { ...save, id: 'queued', sequence: 3, revision: 3 });
  const { generation } = await sessions.acquire(local, sessionId, true);
  lost.reject(new Error('lost reply'));
  await expect(writing).rejects.toThrow('lost reply');
  expect((await queued).status).toBe('denied');
  const recovered = await sessions.reconcileSession(local, sessionId);
  expect(recovered).toMatchObject({ snapshot: { sessionId, revision: 3, state: 'active' }, pending: [],
    confirmed: [{ provider: name, receiptId: 'saved' }] });
  expect(provider.reconcile).toHaveBeenCalledOnce();
  expect(provider.reconcile.mock.calls[0][0]).toBe(sessionId + ':save');
  expect(compareAndSwap).toHaveBeenCalledOnce();
  expect(compareAndSwap.mock.calls[0][2].decisions.filter(d => d.credit)).toHaveLength(1);
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
  expect(provider.close).toHaveBeenCalledOnce();
  expect(await sessions.direct(local, { sessionId, generation, revision: 3, action: 'finish', id: 'finish', sequence: 1 }))
    .toMatchObject({ status: 'accepted' });
  expect(provider.open.mock.lastCall[0]).toMatchObject({ resumeRef: 'after', providerRevision: 2 });
  expect(JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, recovered, await store.read()])).not.toContain('raw-midi');
});

it('keeps uncertainty across a restart, does one lookup per check and never resends the write', async () => {
  const { sessionId, lose, provider, restart, local, compareAndSwap } = await lesson();
  await lose();
  const service = restart();
  provider.reconcile.mockResolvedValueOnce(null).mockResolvedValueOnce({}).mockResolvedValueOnce({ status: 'denied' });
  await service.acquire(local, sessionId);
  for (const count of [2, 3]) {
    const check = await service.reconcileSession(local, sessionId);
    expect(check.pending).toHaveLength(1);
    expect(check.confirmed).toHaveLength(0);
    expect(provider.reconcile).toHaveBeenCalledTimes(count);
    expect(compareAndSwap).not.toHaveBeenCalled();
  }
  expect((await service.reconcileSession(local, sessionId)).confirmed).toHaveLength(1);
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
});

it('requires the live endpoint and current grant before and after lookup', async () => {
  const { sessionId, sessions, ctx, local, lose, provider, compareAndSwap, revoke, store } = await lesson();
  await lose();
  await expect(sessions.reconcileSession(local, sessionId)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(provider.reconcile).not.toHaveBeenCalled();
  provider.reconcile.mockImplementationOnce(() => { revoke(); return { cancelled: true }; });
  await expect(sessions.reconcileSession(ctx, sessionId)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect((await store.read()).pending).toBeTruthy();
});

it('fences a stalled writer, ignores a negative lookup racing it and recovers a late native save', async () => {
  const { sessions, sessionId, provider, ctx, save, receipt, local, compareAndSwap } = await lesson();
  const reply = Promise.withResolvers(), checking = Promise.withResolvers();
  const deadlines = [];
  sessions.schedule = (fn, ms) => {
    if (ms === 10000) deadlines.push(fn);
    return () => {};
  };
  provider.dispatch.mockReturnValueOnce(reply.promise);
  const sending = sessions.direct(ctx, save);
  await vi.waitFor(() => expect(deadlines).toHaveLength(1));
  const current = provider.dispatch.mock.lastCall[1].current;
  expect(current()).toBe(true);
  deadlines[0]();
  await expect(sending).rejects.toMatchObject({ code: 'receipt_timeout' });
  expect(current()).toBe(false);
  expect(provider.close).toHaveBeenCalledOnce();
  provider.reconcile.mockReturnValueOnce(checking.promise);
  const next = sessions.acquire(local, sessionId, true);
  await vi.waitFor(() => expect(deadlines).toHaveLength(2));
  reply.resolve(receipt);
  await vi.waitFor(() => expect(sessions.writing.size).toBe(0));
  checking.resolve({ cancelled: true });
  await next;
  expect((await sessions.store.read()).pending).toBeTruthy();
  expect((await sessions.reconcileSession(local, sessionId)).confirmed).toHaveLength(1);
  expect(compareAndSwap).toHaveBeenCalledOnce();
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
});

it('bounds stalled lookups and requires definitive cancellation before a new command', async () => {
  const { sessions, sessionId, provider, ctx, save, lose, compareAndSwap } = await lesson();
  await lose();
  const never = new Promise(() => {});
  provider.reconcile.mockReturnValueOnce(never).mockRejectedValueOnce(Error('private'))
    .mockResolvedValueOnce({ cancelled: true });
  let timeout;
  sessions.schedule = fn => { timeout = fn; return () => {}; };
  const checking = sessions.reconcileSession(ctx, sessionId);
  await vi.waitFor(() => expect(timeout).toBeTypeOf('function'));
  timeout();
  expect((await checking).pending).toHaveLength(1);
  expect((await sessions.direct(ctx, save)).status).toBe('conflict');
  expect((await sessions.reconcileSession(ctx, sessionId)).pending).toHaveLength(1);
  expect(await sessions.reconcileSession(ctx, sessionId)).toMatchObject({
    snapshot: { revision: 2, state: 'active' }, pending: [], confirmed: [],
  });
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect((await sessions.direct(ctx, { ...save, id: 'new' })).status).toBe('accepted');
  expect(provider.open.mock.lastCall[0]).toMatchObject({ resumeRef: 'before', providerRevision: 1 });
});

it('matches the exact native attempt even when an unrelated result would satisfy the assignment', async () => {
  const { sessions, sessionId, ctx, lose, lookupOutcome, compareAndSwap, store } = await lesson();
  await lose();
  const result = await lookupOutcome();
  lookupOutcome.mockResolvedValueOnce({ ...result, attemptId: 'different' });
  await expect(sessions.reconcileSession(ctx, sessionId)).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect((await store.read()).pending).toBeTruthy();
});

it('restores once after enrollment credit committed but the session replacement failed', async () => {
  const { sessionId, lose, local, restart, store, compareAndSwap, provider } = await lesson();
  await lose();
  store.save.mockRejectedValueOnce(new Error('session unavailable'));
  await expect(restart().acquire(local, sessionId)).rejects.toThrow('session unavailable');
  expect(compareAndSwap).toHaveBeenCalledOnce();
  const second = restart();
  await second.acquire(local, sessionId);
  expect(await second.reconcileSession(local, sessionId)).toMatchObject({ pending: [], snapshot: { revision: 3 } });
  expect(compareAndSwap).toHaveBeenCalledOnce();
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
  expect((await store.read()).evidence).toHaveLength(1);
});

it('abandons a stalled outcome read and ignores its reply after the replacement check has committed', async () => {
  const { sessions, sessionId, ctx, lose, outcomes, lookupOutcome, compareAndSwap, store } = await lesson();
  await lose();
  const outcome = await lookupOutcome();
  const delayed = Promise.withResolvers();
  lookupOutcome.mockReturnValueOnce(delayed.promise);
  let expire;
  outcomes.schedule = fn => { expire = fn; return () => {}; };
  const check = sessions.reconcileSession(ctx, sessionId);
  await vi.waitFor(() => expect(expire).toBeTypeOf('function'));
  expire();
  await expect(check).rejects.toMatchObject({ code: 'receipt_timeout' });
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect((await store.read()).pending).toBeTruthy();
  expect((await sessions.reconcileSession(ctx, sessionId)).confirmed).toHaveLength(1);
  delayed.resolve(outcome);
  await delayed.promise;
  expect(compareAndSwap).toHaveBeenCalledOnce();
});

it('recovers a lost final acknowledgement without issuing a lease on the completed session', async () => {
  const { sessions, sessionId, ctx, local, provider, save, store } = await lesson('fitness.workout');
  provider.dispatch.mockRejectedValueOnce(new Error('lost reply'));
  const { input, ...command } = save;
  await expect(sessions.direct(ctx, { ...command, action: 'finish' })).rejects.toThrow('lost reply');
  sessions.disconnect(ctx.endpointId);
  expect(await sessions.acquire(local, sessionId)).toEqual({ status: 'accepted' });
  expect(sessions.leases.has(sessionId)).toBe(false);
  expect(await store.read()).toMatchObject({ state: 'completed', pending: null, revision: 3 });
  expect((await sessions.acquire(ctx, sessionId)).status).toBe('denied');
});
