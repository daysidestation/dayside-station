import { it, expect, vi } from 'vitest';
import { changeProgram, resolvePlan, validateDefinition } from '../domain/Program.mjs';
import { clipService } from './clips.mjs';
import { Sessions } from './session.mjs';
import { AcquireTarget } from '../../../../../__capabilities/presentation/server/public.mjs';

const resource = { id: 'files:video/clips/boats.webm', revision: 'sample-1' };
const cue = { operation: 'clip', waitFor: 'instructor', favorite: true, privateNotes: 'Only for me', display: 'overlay',
  args: { resource, text: 'Boats', start: 15, end: 32, mix: 'muted', loop: true, speed: 1 } };
const plan = { id: 'art', title: 'Seascape', activities: [{ provider: 'sample', slotId: 'drawing',
  config: { instructions: 'Sketch' }, cues: [{ operation: 'practice' }, cue] }] };

it('copies favorite clips into a frozen revision and excludes instructor cues from independent work', () => {
  const draft = structuredClone(plan);
  const [published] = changeProgram(null, 0, { draft, publish: true }).versions;
  draft.activities[0].cues[1].args.start = 10;
  const copy = published.activities[0].cues[1];
  expect(copy.args.start).toBe(15);
  expect(copy).not.toHaveProperty('favorite');
  expect(resolvePlan(published, { mode: 'independent' }).activities[0].cues).toEqual([{ operation: 'practice' }]);
});

it.each([{ resource: { ...resource, id: 'https://example.org' } }, { resource: { ...resource, id: 'files:video/clips/../x.webm' } },
  { resource: { ...resource, revision: '' } }, { start: -1 }, { end: 15 }, { speed: 0 }, { mix: 'loud' }, { loop: 'yes' }, { href: 'x' }])
('refuses unsafe clip settings %j', args => {
  const draft = structuredClone(plan);
  Object.assign(draft.activities[0].cues[1].args, args);
  expect(() => validateDefinition(draft)).toThrow();
});

async function fixture() {
  const state = { available: true, allowed: true, now: 1 };
  const ctx = { endpointId: 'desk', identity: { actor: { id: 'adult' }, membership: { personId: 'adult' }, session: { id: 'sid' } } };
  const observer = { ...ctx, endpointId: 'phone' };
  const gateway = { present: vi.fn(async () => ({ ok: true, status: 'sent' })), release: vi.fn(), observe: vi.fn() };
  const presentation = new AcquireTarget({ gateway, resolveTarget: id => id, clock: { now: () => state.now } });
  const stored = { sessionId: 'one', mode: 'instructor-led', ownerId: 'adult', state: 'active', cursor: { activity: 0, cue: 0 },
    plan: structuredClone(plan), decisions: [], revision: 2, runs: [{ slotId: 'drawing', resumeRef: 'same' }] };
  const provider = { open: vi.fn(), dispatch: vi.fn(), project: vi.fn(async () => ({ question: 'One?' })) };
  const sessions = new Sessions({ presentation, providers: new Map([['sample', provider]]), clock: () => state.now,
    store: { read: async () => structuredClone(stored) }, newId: () => crypto.randomUUID(), schedule: () => () => {},
    clips: { verify: async () => state.available, targets: async () => [{ id: 'hall', name: 'Hall' }] },
    authorize: async () => state.allowed });
  const { generation } = await sessions.acquire(ctx, 'one');
  const frames = [], other = [];
  await sessions.observe(ctx, 'one', frame => frames.push(frame));
  await sessions.observe(observer, 'one', frame => other.push(frame));
  let sequence = 0;
  const send = (action, input) => sessions.direct(ctx, { sessionId: 'one', generation, id: 'tap-' + ++sequence, sequence,
    action, revision: 2, ...(input && { input }) });
  return { generation, state, send, sessions, ctx, observer, stored, frames, other, gateway, provider };
}

it('publishes only the pinned overlay and keeps the pending native question and cursor intact', async () => {
  const { frames, send, provider, stored, other } = await fixture();
  expect(frames.at(-1).cues[1].privateNotes).toBe(cue.privateNotes);
  expect((await send('present', { index: 1, target: 'overlay' })).status).toBe('accepted');
  expect(other.at(-1).presentation).toMatchObject({ args: cue.args, index: 1, status: 'sent' });
  expect(JSON.stringify(other)).not.toContain(cue.privateNotes);
  expect(JSON.stringify(provider.project.mock.calls)).not.toContain(cue.privateNotes);
  expect((await send('dismiss')).status).toBe('accepted');
  expect(other.at(-1).presentation).toBeFalsy();
  expect(stored.cursor).toEqual({ activity: 0, cue: 0 });
  expect(provider.dispatch).not.toHaveBeenCalled();
});

it('keeps direction when the selection is not a clip cue', async () => {
  const { send, sessions, other } = await fixture();
  expect((await send('present', { index: 7, target: 'overlay' })).status).toBe('conflict');
  expect(sessions.leases.get('one')?.lease).toBeTruthy();
  expect(other.at(-1).presentation).toBeFalsy();
});

it('refuses caller-supplied playback commands and unsupported TV options without an external load', async () => {
  const { send, gateway } = await fixture();
  await expect(send('present', { index: 1, target: 'hall', content: 'other' })).rejects.toMatchObject({ code: 'invalid_program' });
  const other = await fixture();
  await other.send('present', { index: 1, target: 'hall' });
  expect(other.frames.at(-1).presentation.status).toBe('failed');
  expect(other.gateway.present).not.toHaveBeenCalled();
  expect(gateway.present).not.toHaveBeenCalled();
});

it('holds sent-only delivery until dismissal and never releases a newer claim during delayed cleanup', async () => {
  const { send, stored, gateway, sessions, frames, provider, generation, ctx } = await fixture();
  stored.plan.activities[0].cues[1].args = { resource, start: 0, loop: false, mix: 'original', speed: 1 };
  const late = Promise.withResolvers();
  gateway.release.mockImplementationOnce(async (_handle, signal) => { await late.promise; expect(signal.cancelled).toBe(true); });
  await send('present', { index: 1, target: 'hall' });
  expect(frames.at(-1).presentation.status).toBe('sent');
  expect(gateway.present.mock.calls[0][1]).toEqual({ kind: 'play', content: resource.id });
  expect((await send('next')).status).toBe('conflict');
  expect(provider.dispatch).not.toHaveBeenCalled();
  await sessions.direct(ctx,
    { sessionId: 'one', generation, sequence: 2, revision: 2, action: 'dismiss', id: 'stop' });
  expect(frames.at(-1).presentation).toBeFalsy();
  await sessions.direct(ctx,
    { sessionId: 'one', generation, sequence: 3, revision: 2, action: 'present', input: { index: 1, target: 'overlay' }, id: 'new' });
  expect(frames.at(-1).presentation.target).toBe('overlay');
  const next = sessions.presentation.acquire({ owner: 'show', actor: 'other', current: () => true, authorized: async () => true },
    { device: 'hall', kind: 'screen' }, 'scene');
  late.resolve();
  await gateway.release.mock.results[0].value;
  expect(sessions.presentation.owns(next)).toBe(true);
});

it('rechecks the pin and lease after an asynchronous lookup', async () => {
  const { sessions, send, gateway, frames, state } = await fixture();
  state.available = false;
  await send('present', { index: 1, target: 'overlay' });
  expect(frames.at(-1).presentation.status).toBe('failed');
  sessions.clips.verify = async () => { state.now += 30_000; return true; };
  expect((await send('present', { index: 1, target: 'overlay' })).status).toBe('denied');
  expect(gateway.present).not.toHaveBeenCalled();
});

it('does not resurrect a dismissed overlay when delayed renewal fails', async () => {
  const { sessions, send, ctx, generation, frames } = await fixture();
  await send('present', { index: 1, target: 'overlay' });
  const pending = Promise.withResolvers();
  const lookup = Promise.withResolvers();
  sessions.clips.verify = async () => { lookup.resolve(); return pending.promise; };
  const renewal = sessions.renew(ctx, 'one', generation);
  await lookup.promise;
  await send('dismiss');
  pending.resolve(false);
  await renewal;
  expect(frames.at(-1).presentation).toBeFalsy();
});

it('can renew while a screen wakes and rechecks permission before delivery', async () => {
  const { sessions, send, ctx, generation, state, stored, gateway, frames } = await fixture();
  stored.plan.activities[0].cues[1].args = { resource, start: 0, loop: false, mix: 'original', speed: 1 };
  const pending = Promise.withResolvers();
  const wake = Promise.withResolvers();
  gateway.present.mockImplementationOnce(async (_handle, _cue, signal) => {
    wake.resolve();
    await pending.promise;
    return { ok: await signal.authorized(), status: 'on' };
  });
  const result = send('present', { index: 1, target: 'hall' });
  await wake.promise;
  for (let i = 0; i < 4; ++i) {
    state.now += 20_000;
    expect(await sessions.renew(ctx, 'one', generation)).toEqual({ status: 'accepted' });
  }
  state.available = false;
  pending.resolve();
  expect((await result).status).toBe('accepted');
  expect(frames.at(-1).presentation.status).toBe('failed');
  expect(sessions.presentation.available('hall')).toBe(true);
});

it('drops the lease and clears all prior presentation data on renewal denial', async () => {
  const { sessions, send, ctx, generation, state } = await fixture();
  await send('present', { index: 1, target: 'overlay' });
  state.allowed = false;
  expect(await sessions.renew(ctx, 'one', generation)).toEqual({ status: 'denied' });
  expect(sessions.leases.has('one')).toBe(false);
});

it('recovers playback access failure without replacing the active lesson', async () => {
  const { sessions, send, ctx, generation, frames, provider } = await fixture();
  await send('present', { index: 1, target: 'overlay' });
  sessions.clips.verify = async () => { throw new Error('unavailable'); };
  expect(await sessions.renew(ctx, 'one', generation)).toEqual({ status: 'accepted' });
  expect(frames.at(-1).presentation.status).toBe('failed');
  expect(frames.at(-1).activity.question).toBe('One?');
  expect(provider.dispatch).not.toHaveBeenCalled();
});

it('refuses a content scope change during search and device revocation while a cast grant is pending', async () => {
  let policyRevision = 1, allowed = true;
  const identity = { membership: { personId: 'sample' } };
  const iam = { current: () => true, accessService: { authorize: async (_, action) => ({
    effect: action === 'device.write' && !allowed ? 'deny' : 'allow', policyRevision,
  }) } };
  const catalog = { search: vi.fn(async () => [resource]) };
  const authorizePlayback = vi.fn(async ({ itemId, audience, operation }) => {
    allowed = false;
    return { itemId, audience, operation, ownerId: 'home', ok: true, expiresAt: 10 };
  });
  const clips = clipService({ iam, catalog, authorizePlayback, clock: () => 1, householdId: 'home' });
  catalog.search.mockImplementationOnce(async () => { policyRevision++; return [resource]; });
  await expect(clips.search(identity, 'boat')).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(await clips.verify(identity, { resource }, 'hall')).toBe(false);
  expect(authorizePlayback.mock.calls[0][0]).toMatchObject({ itemId: resource.id, audience: 'sample', operation: 'cast' });
});

it.each(['screen', 'piano'])('leaves the existing %s claim alone on failure, overlay and unpaired dismissal', async kind => {
  const { sessions, send, gateway, generation, ctx } = await fixture();
  const handle = await sessions.acquireTarget(ctx, { sessionId: 'one', generation, slot: 'drawing', target: { kind, device: 'hall' } });
  expect(sessions.presentation.owns(handle)).toBe(true);
  for (const action of ['dismiss', 'hall', 'overlay', 'dismiss']) {
    if (action === 'dismiss') await send('dismiss');
    else await send('present', { index: 1, target: action });
    expect(sessions.presentation.owns(handle)).toBe(true);
  }
  expect(gateway.release).not.toHaveBeenCalled();
});

it('stops a pending presentation immediately, allowing a new cue before a late wake', async () => {
  const { send, sessions, gateway, stored, frames } = await fixture();
  stored.plan.activities[0].cues[1].args = { resource, start: 0, loop: false, mix: 'original', speed: 1 };
  const wake = Promise.withResolvers(), pending = Promise.withResolvers();
  const load = vi.fn();
  gateway.present.mockImplementationOnce(async (_handle, _cue, signal) => {
    pending.resolve();
    await wake.promise;
    if (!signal.cancelled && await signal.authorized()) load();
    return { ok: true, status: 'on' };
  });
  const result = send('present', { index: 1, target: 'hall' });
  await pending.promise;
  expect(frames.at(-1).presentation?.status).toBe('pending');
  expect((await send('dismiss')).status).toBe('accepted');
  expect(sessions.presentation.available('hall')).toBe(true);
  expect(gateway.release).not.toHaveBeenCalled();
  await send('present', { index: 1, target: 'overlay' });
  wake.resolve();
  await result;
  await gateway.present.mock.results[0].value;
  expect(load).not.toHaveBeenCalled();
  expect(frames.at(-1).presentation.target).toBe('overlay');
});

it('blocks capture of a protected or changed library clip without blocking playback', async () => {
  const iam = { current: () => true, accessService: { authorize: () => ({ effect: 'allow', policyRevision: 1 }) } };
  const catalog = { search: vi.fn(async () => [{ ...resource, captureDisabled: true }]) };
  const clips = clipService({ iam, catalog, householdId: 'home' });
  expect(await clips.mayCapture({}, resource)).toBe(false);
  expect(await clips.verify({}, { resource })).toBe(true);
  catalog.search.mockResolvedValue([resource]);
  expect(await clips.mayCapture({}, resource)).toBe(true);
  expect(await clips.mayCapture({}, { ...resource, revision: 'prior' })).toBe(false);
});
