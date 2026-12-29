import { expect, it, vi } from 'vitest';
import { Sessions } from '../../../instruct/server/application/session.mjs';

async function paused() {
  let id = 0, now = 1, revision = 2;
  const source = { endpointId: 'tablet', identity: { actor: { id: 'adult' }, membership: { personId: 'adult' }, session: { id: 'sid' } } };
  const target = { endpointId: 'desk', identity: { actor: { id: 'learner' }, membership: { personId: 'sam' }, session: { id: 'other' } } };
  const session = { sessionId: 'lesson', householdId: 'home', participantId: 'sam', ownerId: 'adult',
    assignmentId: 'run:step:1', launchRevision: 2, revision: 3, state: 'paused', mode: 'supervised',
    cursor: { activity: 0, cue: 0 }, decisions: [], attempts: [], runs: [{ slotId: 'a', stepKey: 'step', resumeRef: 'native' }],
    plan: { title: 'Practice', activities: [{ slotId: 'a', provider: 'school.lesson', config: {} }] } };
  const store = { read: async () => structuredClone(session), save: vi.fn() };
  const provider = { dispatch: vi.fn(() => ({})), open: vi.fn(() => ({})), close: vi.fn() };
  const deps = { clock: () => now, store, providers: new Map([['school.lesson', provider]]),
    newId: () => 'id-' + ++id, authorize: async ctx => !ctx.revoked, schedule: () => () => {},
    enrollment: { bind: () => ({ continuation: async () => revision,
      withRevision: (id, expected, commit) => expected === revision ? commit() : null }) } };
  const sessions = new Sessions(deps);
  const frames = [];
  await sessions.observe(target, 'lesson', frame => frames.push(frame));
  const { generation } = await sessions.acquire(source, 'lesson');
  const offer = () => sessions.offerAssignment(source, { sessionId: 'lesson', generation, revision: 3 });
  const token = () => frames.at(-1).handoff?.token;
  const redeem = (value, ctx = target) => sessions.resumeAssignment(ctx, value);
  return { session, source, generation, target, frames, sessions, provider, store, offer, token, redeem,
    restart: () => new Sessions(deps), advance: ms => { now += ms; }, change: () => ++revision };
}

it('preserves a frozen period', async () => {
  const { session, source, generation, target, frames, sessions, provider, offer, token, redeem } = await paused();
  const frozenBefore = structuredClone(session);
  await offer();
  const value = token();
  expect(value).toBeTruthy();
  const result = await redeem(value);
  expect(result.status).toBe('accepted');
  expect(frames.at(-1)).toMatchObject({ state: 'paused', control: 'mine' });
  expect(session).toEqual(frozenBefore);
  const resume = { action: 'resume', id: 'resume', sessionId: 'lesson', sequence: 1, revision: 3 };
  expect((await sessions.direct(source, { ...resume, generation })).status).toBe('denied');
  expect((await sessions.direct(target, { ...resume, generation: result.generation })).status).toBe('accepted');
  expect(provider.open.mock.calls[0][0].resumeRef).toBe('native');
  expect(provider.dispatch).toHaveBeenCalledOnce();
  expect(await redeem(value)).toMatchObject({ status: 403 });
});

it('offers only on a verified second endpoint and consumes all outstanding tokens in one transfer', async () => {
  const { sessions, source, target, frames, offer, redeem, token } = await paused();
  const other = { ...target, endpointId: 'other' };
  const second = [];
  const wrong = [];
  const sender = [];
  await sessions.observe(other, 'lesson', frame => second.push(frame));
  await sessions.observe({ ...source, endpointId: 'third' }, 'lesson', frame => wrong.push(frame));
  await sessions.observe(source, 'lesson', frame => sender.push(frame));
  await offer();
  const first = token();
  const another = second.at(-1).handoff.token;
  expect(first).not.toEqual(another);
  expect(sender.at(-1).handoff.token).toBeUndefined();
  expect(wrong.at(-1).handoff).toBeUndefined();
  expect(await redeem(first, other)).toEqual({ status: 403 });
  expect(await redeem(first, source)).toEqual({ status: 403 });
  expect(await sessions.resumeAssignment(target, first, 'foreign')).toEqual({ status: 403 });
  const result = await Promise.all([redeem(first), redeem(another, other)]);
  expect(result.map(row => row.status)).toEqual(['accepted', 403]);
  expect(frames.at(-1).handoff).toBeUndefined();
  expect(sender.at(-1)).toMatchObject({ control: 'busy', state: 'paused' });
});

it.each(['expired', 'revoked', 'source revoked', 'disconnect', 'takeover', 'cursor', 'changed run', 'restart', 'pending'])(
  'keeps a %s handoff paused with no provider action', async cause => {
    const f = await paused();
    await f.offer();
    const first = f.token();
    expect(first).toBeTruthy();
    if (cause === 'expired') {
      for (let i = 0; i < 6; i++) {
        f.advance(10000);
        expect((await f.sessions.renew(f.source, 'lesson', f.generation)).status).toBe('accepted');
      }
    }
    if (cause === 'revoked') f.target.revoked = true;
    if (cause === 'source revoked') f.source.revoked = true;
    if (cause === 'disconnect') f.sessions.disconnect('desk');
    if (cause === 'takeover') await f.sessions.acquire({ ...f.source, endpointId: 'local' }, 'lesson', true);
    if (cause === 'cursor') f.session.revision++;
    if (cause === 'changed run') f.change();
    if (cause === 'pending') f.session.pending = { key: 'pending' };
    const service = cause === 'restart' ? f.restart() : f.sessions;
    expect(await service.resumeAssignment(f.target, first, 'lesson')).toEqual({ status: 403 });
    expect(f.session.state).toBe('paused');
    expect(f.store.save).not.toHaveBeenCalled();
    expect(f.provider.open).not.toHaveBeenCalled();
    if (cause === 'expired') {
      expect((await f.offer()).status).toBe('accepted');
      expect(f.token()).not.toEqual(first);
      expect(await f.redeem(first)).toEqual({ status: 403 });
      expect((await f.redeem(f.token())).status).toBe('accepted');
    }
  },
);

it('rechecks the run under lock after an authorization wait before consuming the lease', async () => {
  const f = await paused();
  await f.offer();
  const token = f.token();
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.sessions.authorize = async ctx => {
    if (ctx === f.source) {
      waiting.resolve();
      await release.promise;
    }
    return true;
  };
  const redemption = f.redeem(token);
  await waiting.promise;
  f.change();
  release.resolve();
  expect(await redemption).toEqual({ status: 403 });
  expect(f.session.state).toBe('paused');
  expect(f.sessions.leases.get('lesson').lease.generation).toBe(f.generation);
  expect(f.provider.open).not.toHaveBeenCalled();
});
