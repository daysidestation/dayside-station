import { it, expect, vi } from 'vitest';
import { Sessions } from './session.mjs';

function fixture() {
  let time = 1, id = 0, authorized = true;
  const clock = { advance: ms => { time += ms; } };
  const actor = { kind: 'account', id: 'adult' };
  const ctx = { identity: { actor, session: { id: 'sid' }, membership: { personId: 'sam' } }, householdId: 'sample', endpointId: 'connection' };
  const records = new Map();
  const store = {
    list: async () => structuredClone([...records.values()]),
    read: async key => structuredClone(records.get(key)),
    save: async value => records.set(value.sessionId, structuredClone(value)),
  };
  const provider = {
    validate: vi.fn(() => true),
    open: vi.fn(() => ({ secretHandle: 'must-never-leave' })),
    dispatch: vi.fn(async () => ({ resumeRef: 'place-1', attemptId: 'performance' })),
    close: vi.fn(), observe: vi.fn(() => vi.fn()),
  };
  const callStart = vi.fn();
  const services = { store, newId: () => 'id-' + ++id, clock: () => time, callStart, authorize: async () => authorized,
    providers: new Map([['instruct.prompt', provider]]), schedule: () => () => {} };
  const sessions = new Sessions(services);
  const open = async (mode = 'instructor-led') => {
    const { sessionId } = await sessions.openSession(ctx, { instructions: 'Practice rhythm', mode });
    const { generation } = await sessions.acquire(ctx, sessionId);
    const command = (action, sequence = 1) => ({ sessionId, action, sequence, generation, revision: sequence, id: 'cmd-' + sequence });
    return { sessionId, generation, command };
  };
  return { ctx, sessions, services, provider, clock, store, open, callStart, revoke: () => { authorized = false; } };
}

it('expires at thirty seconds', async () => {
  const { ctx, sessions, open, provider, clock, callStart } = fixture();
  const { command } = await open();
  clock.advance(30000);
  expect((await sessions.direct(ctx, command('start'))).status).toBe('denied');
  expect(provider.dispatch).not.toHaveBeenCalled();
  expect(callStart).not.toHaveBeenCalled();
});

it('deduplicates concurrent taps and conflicts on changed arguments with one native dispatch', async () => {
  const { ctx, sessions, open, provider } = fixture();
  const { command } = await open();
  const start = command('start');
  const first = await Promise.all([sessions.direct(ctx, start), sessions.direct(ctx, start)]);
  expect(first[0].status).toBe('accepted');
  expect(first[1]).toEqual(first[0]);
  expect((await sessions.direct(ctx, { ...start, action: 'repeat' })).status).toBe('conflict');
  expect(provider.dispatch).toHaveBeenCalledTimes(1);
});

it.each(['independent', 'supervised', 'instructor-led'])('runs an unscheduled %s lesson, keeping attempt separate from cursor and releasing once', async mode => {
  const { ctx, sessions, open, provider, store } = fixture();
  const { sessionId, command } = await open(mode);
  const frames = [];
  const stop = await sessions.observe(ctx, sessionId, snapshot => frames.push(snapshot));
  expect(frames[0].state).toBe('ready');
  const actions = ['start', 'repeat', 'hold', 'resume', 'finish'];
  for (const [index, action] of actions.entries()) {
    expect((await sessions.direct(ctx, command(action, index + 1))).status).toBe('accepted');
  }
  expect(frames.map(frame => frame.state)).toEqual(['ready', 'active', 'active', 'paused', 'active', 'completed']);
  const record = await store.read(sessionId);
  expect(record.attempts).toHaveLength(1);
  expect(record.decisions.map(item => item.action)).toEqual(actions);
  expect(JSON.stringify([frames, record])).not.toContain('must-never-leave');
  expect(provider.close).toHaveBeenCalledTimes(1);
  stop();
});

it('recovers only by snapshot after a restart and opens the native resume reference on new direction', async () => {
  const { ctx, sessions, open, provider, services } = fixture();
  const { sessionId, command, generation } = await open();
  await sessions.direct(ctx, command('start'));
  const next = new Sessions(services);
  const stream = vi.fn();
  await next.observe(ctx, sessionId, stream);
  expect(stream).toHaveBeenCalledWith(expect.objectContaining({ state: 'active', revision: 2 }));
  expect((await next.direct(ctx, command('repeat', 2))).status).toBe('denied');
  const lease = await next.acquire(ctx, sessionId);
  expect(lease.generation).not.toBe(generation);
  await next.direct(ctx, { ...command('repeat', 2), generation: lease.generation, sequence: 1 });
  expect(provider.open.mock.lastCall[0].resumeRef).toBe('place-1');
  expect(provider.dispatch).toHaveBeenCalledTimes(2);
});

it.each(['takeover', 'revocation', 'disconnect', 'expiry'])('invalidates queued work immediately on %s', async change => {
  const { ctx, sessions, open, provider, revoke, clock } = fixture();
  const { sessionId, command } = await open();
  const running = Promise.withResolvers();
  provider.dispatch.mockImplementationOnce(() => running.promise);
  const first = sessions.direct(ctx, command('start'));
  await vi.waitFor(() => expect(provider.dispatch).toHaveBeenCalledOnce());
  const queued = sessions.direct(ctx, command('repeat', 2));
  if (change === 'takeover') expect((await sessions.acquire({ ...ctx, endpointId: 'local' }, sessionId, true)).generation).toBeTruthy();
  if (change === 'revocation') revoke();
  if (change === 'disconnect') sessions.disconnect(ctx.endpointId);
  if (change === 'expiry') clock.advance(30000);
  running.resolve({});
  await first;
  expect((await queued).status).toBe('denied');
  expect(provider.dispatch).toHaveBeenCalledOnce();
});

it('denies other endpoints and principals, refuses sequence gaps and checks revisions before dispatch', async () => {
  const { ctx, sessions, open, provider } = fixture();
  const { sessionId, command } = await open();
  const foreign = { ...ctx, identity: { ...ctx.identity, session: { id: 'different' } } };
  const other = { ...ctx, endpointId: 'other' };
  expect(await sessions.acquire(other, sessionId)).toEqual({ status: 'conflict' });
  for (const viewer of [foreign, other]) expect(await sessions.direct(viewer, command('start'))).toEqual({ status: 'denied' });
  for (const patch of [{ sequence: 2 }, { revision: 2 }, { action: 'finish' }]) {
    expect(await sessions.direct(ctx, { ...command('start'), ...patch })).toEqual({ status: 'conflict' });
  }
  expect(provider.dispatch).not.toHaveBeenCalled();
});

it('delivers no further private snapshots on revocation and releases a held activity', async () => {
  const { ctx, sessions, open, provider, revoke } = fixture();
  const { command, sessionId } = await open();
  const stream = vi.fn();
  await sessions.observe(ctx, sessionId, stream);
  await sessions.direct(ctx, command('start'));
  revoke();
  await sessions.refresh(ctx, sessionId);
  expect(stream).toHaveBeenCalledTimes(2);
  expect(provider.close).toHaveBeenCalledOnce();
  await expect(sessions.observe(ctx, sessionId, stream)).rejects.toMatchObject({ code: 'instruct_denied' });
});

it('checks confirmation before resolving an uncertain provider write after restart and never resends it', async () => {
  const { ctx, sessions, open, provider, services, store } = fixture();
  const { sessionId, command } = await open();
  provider.dispatch.mockRejectedValueOnce(new Error('lost acknowledgement'));
  await expect(sessions.direct(ctx, command('start'))).rejects.toThrow('lost acknowledgement');
  expect((await store.read(sessionId)).pending.key).toBe(sessionId + ':cmd-1');
  provider.lookup = vi.fn(async () => ({ resumeRef: 'resumed' }));
  const restarted = new Sessions(services);
  await restarted.acquire(ctx, sessionId);
  expect(provider.lookup).toHaveBeenCalledWith(sessionId + ':cmd-1');
  expect(provider.dispatch).toHaveBeenCalledOnce();
  expect(await store.read(sessionId)).toMatchObject({ pending: null, state: 'active', revision: 2, runs: [{ resumeRef: 'resumed' }] });
});

it('checks an enrollment before launch, preserves its selections across cues and forwards only native receipt references', async () => {
  const { ctx, services, provider, store } = fixture();
  const plan = { id: 'art', revision: 1, title: 'Drawing', activities: [
    { provider: 'instruct.prompt', slotId: 'shape', config: { instructions: 'Sketch' },
      cues: [{ operation: 'prompt', args: { text: 'Draw a line' } }, { operation: 'practice' }] },
    { provider: 'instruct.prompt', slotId: 'color', config: { instructions: 'Shade' } },
  ] };
  const prepare = vi.fn(async () => ({ participantId: 'student', plan }));
  const launch = vi.fn(async () => ({ launchRevision: 3, plan }));
  const recordOutcome = vi.fn();
  const sessions = new Sessions({ ...services, recordOutcome, enrollment: { bind: () => ({ prepare, launch }) } });
  const input = { mode: 'supervised', assignmentId: 'sample:step:1', expectedRevision: 2 };
  provider.validate.mockReturnValueOnce(false);
  await expect(sessions.openSession(ctx, input)).rejects.toMatchObject({ code: 'material_unavailable' });
  expect(launch).not.toHaveBeenCalled();
  const { sessionId } = await sessions.openSession(ctx, input);
  expect(launch).toHaveBeenCalledWith(input.assignmentId, ctx.identity.actor, 2);
  const { generation } = await sessions.acquire(ctx, sessionId);
  provider.dispatch.mockResolvedValueOnce({ receiptId: 'native', revision: 5, private: 'secret' });
  const send = (action, sequence) => sessions.direct(ctx, { action, sequence, generation, sessionId, revision: sequence, id: 'id-' + sequence });
  await send('start', 1);
  await send('next', 2);
  expect(provider.open).toHaveBeenCalledOnce();
  expect(provider.dispatch.mock.lastCall[1].expectedRevision).toBe(5);
  expect((await store.read(sessionId)).cursor).toEqual({ activity: 0, cue: 1 });
  await send('next', 3);
  await send('repeat', 4);
  expect(provider.open).toHaveBeenCalledTimes(2);
  expect(provider.close).toHaveBeenCalledOnce();
  expect(recordOutcome).toHaveBeenCalledWith({
    ...ctx, participantId: 'student', expected: { key: input.assignmentId, slotId: 'shape', activityRevision: 1 },
    permitted: expect.any(Function),
  }, { provider: 'instruct.prompt', receiptId: 'native' }, 3);
  expect(JSON.stringify(await store.read(sessionId))).not.toContain('secret');
});

it('safely disposes an activity on the renewed deadline even without another command', async () => {
  const { sessions, provider, ctx, clock, open } = fixture();
  const tasks = [];
  sessions.schedule = (fn, delay) => {
    if (delay === 10000) return vi.fn();
    expect(delay).toBe(30000);
    tasks.push(fn);
    return vi.fn();
  };
  const { command, sessionId, generation } = await open();
  await sessions.direct(ctx, command('start'));
  clock.advance(20000);
  expect((await sessions.renew(ctx, sessionId, generation)).status).toBe('accepted');
  clock.advance(10000);
  tasks[0]();
  expect(provider.close).not.toHaveBeenCalled();
  clock.advance(20000);
  tasks[1]();
  expect(provider.close).toHaveBeenCalledOnce();
  expect((await sessions.direct(ctx, command('repeat', 2))).status).toBe('denied');
});

it('checks for a late receipt after takeover without a second native dispatch', async () => {
  const { sessions, provider, ctx, open, store } = fixture();
  const { sessionId, command } = await open();
  const running = Promise.withResolvers();
  provider.dispatch.mockImplementationOnce(() => running.promise);
  provider.lookup = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ status: 'accepted', attemptId: 'late' });
  const first = sessions.direct(ctx, command('start'));
  await vi.waitFor(() => expect(provider.dispatch).toHaveBeenCalledOnce());
  const next = { ...ctx, endpointId: 'next' };
  const frames = [];
  await sessions.observe(next, sessionId, frame => frames.push(frame));
  const { generation } = await sessions.acquire(next, sessionId, true);
  expect(frames.at(-1)).toMatchObject({ control: 'mine', pending: true });
  expect(provider.lookup).not.toHaveBeenCalled();
  running.reject(new Error('lost acknowledgement'));
  await expect(first).rejects.toThrow('lost acknowledgement');
  await vi.waitFor(() => expect(provider.lookup).toHaveBeenCalledOnce());
  expect(provider.lookup).toHaveBeenCalledWith(sessionId + ':cmd-1');
  await sessions.refresh(next, sessionId, generation);
  expect(frames.at(-1)).toMatchObject({ control: 'mine', pending: false, state: 'active', revision: 2 });
  expect((await store.read(sessionId)).attempts).toEqual([{ slotId: 'prompt', id: 'late' }]);
  expect(provider.dispatch).toHaveBeenCalledOnce();
});

it('projects observation without direction when the write permission is absent', async () => {
  const { sessions, ctx, open } = fixture();
  const { sessionId } = await open();
  sessions.authorize = async (_, __, write) => !write;
  const stream = vi.fn();
  await sessions.observe(ctx, sessionId, stream);
  expect(stream.mock.lastCall[0]).toMatchObject({ control: 'available', canDirect: false });
});

it.each(['read', 'send'])('logs a release %s failure and reconnects affected observers with a new snapshot', async failure => {
  const { sessions, store, ctx, open } = fixture();
  const { sessionId } = await open();
  const retry = vi.fn();
  const stream = vi.fn();
  sessions.logger = { warn: vi.fn() };
  await sessions.observe({ ...ctx, endpointId: 'watcher', retry }, sessionId, stream);
  const error = new Error('private error');
  if (failure === 'read') vi.spyOn(store, 'read').mockRejectedValueOnce(error);
  else stream.mockRejectedValueOnce(error);
  sessions.disconnect(ctx.endpointId);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(sessions.logger.warn).toHaveBeenCalledWith('instruct.snapshot.failed', expect.objectContaining({ sessionId }));
  expect(JSON.stringify(sessions.logger.warn.mock.calls)).not.toContain('private error');
  await sessions.observe({ ...ctx, endpointId: 'replacement' }, sessionId, stream);
  expect(stream.mock.lastCall[0].control).toBe('available');
});

it('an acquisition waiting on authorization cannot leave a previous slot holding the target', async () => {
  const { sessions, ctx, open, store } = fixture();
  const { sessionId, generation, command } = await open();
  const session = await store.read(sessionId);
  session.plan.activities.push({ ...session.plan.activities[0], slotId: 'second' });
  session.runs.push({ slotId: 'second' });
  await store.save(session);
  await sessions.direct(ctx, command('start'));
  let held;
  sessions.presentation = {
    acquire: (_ctx, _target, slot) => (held = { slot, generation: 'g' }),
    release: handle => { if (held === handle) held = null; },
    owns: handle => Boolean(handle && handle === held),
  };
  const entered = Promise.withResolvers(), allowed = Promise.withResolvers();
  sessions.authorize = vi.fn(async () => true).mockImplementationOnce(async () => { entered.resolve(); return allowed.promise; });
  const claim = slot => sessions.acquireTarget(ctx, { sessionId, generation, slot, target: { device: 'hall', kind: 'screen' } });
  const old = claim('prompt');
  await entered.promise;
  const change = sessions.direct(ctx, command('next', 2));
  await new Promise(resolve => setImmediate(resolve));
  allowed.resolve(true);
  await old;
  expect((await change).status).toBe('accepted');
  expect((await sessions.renew(ctx, sessionId, generation)).status).toBe('accepted');
  expect((await claim('second')).slot).toBe('second');
});

it('rejects delayed participant consent across takeover and hold including an in-flight authorization', async () => {
  const { sessions, provider, open, ctx } = fixture();
  provider.project = () => ({ participant: true });
  provider.contribution = input => input;
  const { command, sessionId } = await open();
  const phone = { ...ctx, endpointId: 'phone' };
  const frames = [];
  await sessions.observe(phone, sessionId, frame => frames.push(frame));
  await sessions.direct(ctx, command('start'));
  const token = () => frames.at(-1).activity.contributionToken;
  const share = contributionToken => sessions.contribute(phone, { sessionId, slotId: 'prompt', contributionToken, input: { pulse: 111 } });
  const first = token();
  expect(first).toBeTruthy();
  expect(first).not.toEqual(command('start').generation);
  await sessions.direct(ctx, command('hold', 2));
  await sessions.direct(ctx, command('resume', 3));
  expect(token()).not.toEqual(first);
  expect((await share(first)).status).toBe('denied');
  const second = token();
  const waiting = Promise.withResolvers();
  const started = Promise.withResolvers();
  const original = sessions.authorize;
  sessions.authorize = async caller => {
    if (caller === phone) {
      sessions.authorize = original;
      started.resolve();
      return waiting.promise;
    }
    return true;
  };
  const late = share(second);
  await started.promise;
  const other = { ...ctx, endpointId: 'new' };
  await sessions.acquire(other, sessionId, true);
  waiting.resolve(true);
  expect((await late).status).toBe('denied');
  expect((await share(second)).status).toBe('denied');
  expect(sessions.leases.get(sessionId).contribution).toBeFalsy();
  expect((await share(token())).status).toBe('accepted');
});

it('keeps demonstrations out of the native record, restores practice and discards previews on takeover', async () => {
  const { ctx, sessions, open, provider, store } = fixture();
  provider.teaching = () => ['demonstrate', 'your-turn', 'watch', 'clear'];
  provider.preview = input => input.note === 60 ? { note: input.note } : null;
  provider.project = () => ({ work: 'unfinished' });
  provider.accepts = () => true;
  const { command, sessionId } = await open();
  const frames = [];
  await sessions.observe(ctx, sessionId, frame => frames.push(frame));
  await sessions.direct(ctx, command('start'));
  const before = await store.read(sessionId);
  const move = (n, move) => sessions.direct(ctx, { ...command('activity', n),
    revision: frames.at(-1).revision, input: { type: 'teaching', move } });
  expect((await move(2, 'demonstrate')).status).toBe('accepted');
  expect(frames.at(-1).teaching.turn).toBe('demonstrator');
  await sessions.direct(ctx, { ...command('activity', 3), revision: frames.at(-1).revision, input: { note: 60 } });
  expect(frames.at(-1).teaching.preview).toEqual({ note: 60 });
  expect(provider.dispatch).toHaveBeenCalledTimes(1);
  expect((await store.read(sessionId)).attempts).toEqual(before.attempts);
  expect(JSON.stringify(await store.read(sessionId))).not.toContain('"note"');
  await move(4, 'clear');
  expect(frames.at(-1).teaching.turn).toBe('learner');
  expect(frames.at(-1).activity.work).toBe('unfinished');
  await move(5, 'demonstrate');
  await sessions.acquire(ctx, sessionId, true);
  expect(frames.at(-1).teaching.turn).toBe('learner');
  expect(frames.at(-1).teaching.preview).toBeUndefined();
  expect(provider.dispatch.mock.calls[0][1]).toMatchObject({ actorId: 'adult', turn: 'learner' });
});

it('hands direction back to a connected learner without granting two screens control', async () => {
  const { ctx, sessions, open, provider } = fixture();
  provider.teaching = () => ['demonstrate', 'your-turn', 'watch', 'clear'];
  provider.project = () => ({ work: 'unfinished' });
  const { sessionId, command } = await open();
  await sessions.direct(ctx, command('start'));
  const frames = [];
  await sessions.observe(ctx, sessionId, frame => frames.push(frame));
  const instructor = { ...ctx, endpointId: 'teacher-screen', identity: {
    ...ctx.identity, membership: { personId: 'teacher' }, session: { id: 'second' },
  } };
  const { generation } = await sessions.acquire(instructor, sessionId, true);
  const move = (sequence, name) => sessions.direct(instructor, {
    ...command('activity', sequence), id: 'teacher-' + sequence, revision: 2,
    generation, input: { type: 'teaching', move: name },
  });
  expect((await move(1, 'demonstrate')).status).toBe('accepted');
  expect(frames.at(-1).teaching.turn).toBe('demonstrator');
  expect((await move(2, 'your-turn')).status).toBe('accepted');
  expect(frames.at(-1).control).toBe('available');
  expect((await sessions.acquire(ctx, sessionId)).status).toBe('accepted');
  expect((await move(3, 'demonstrate')).status).toBe('denied');
  expect(frames.at(-1).activity).toEqual({ work: 'unfinished' });
});

it('reports a guardian only in the observed lesson and clears presence on disconnect', async () => {
  const { sessions, ctx, open } = fixture();
  const { sessionId } = await open();
  const guardian = { ...ctx, identity: { ...ctx.identity, membership: { ...ctx.identity.membership, roles: ['owner'] } } };
  const stop = await sessions.observe(guardian, sessionId, vi.fn());
  expect(sessions.guardianPresent(sessionId)).toBe(true);
  expect(sessions.guardianPresent('other')).toBe(false);
  stop();
  expect(sessions.guardianPresent(sessionId)).toBe(false);
});
