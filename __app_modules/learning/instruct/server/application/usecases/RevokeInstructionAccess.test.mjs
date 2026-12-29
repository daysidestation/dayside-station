import { expect, it, vi } from 'vitest';
import * as operations from '../access.mjs';
import { Sessions } from '../session.mjs';

function setup() {
  const householdId = 'home';
  const grant = { id: 'g', householdId, accountId: 'teacher', personId: 'teacher-person', participantId: 'alex',
    resourceId: 'run', discipline: 'instruct', actions: ['identify', 'enrollment', 'activity'],
    startsAt: 0, expiresAt: 80, effect: 'allow', condition: 'standing' };
  const identity = (id, role) => ({ householdId, actor: { kind: 'account', id }, membership: { householdId, accountId: id,
    active: true, ageClass: 'adult', roles: [role], personId: id + '-person', revision: 1 },
    session: { id }, evidence: [{ kind: 'session', ref: id, expiresAt: 100 }] });
  const guest = identity('teacher', 'instruct-only');
  const guardian = { householdId, identity: identity('parent', 'admin') };
  const iam = { members: () => [guest.membership, guardian.identity.membership], current: vi.fn(() => true),
    accessService: { authorize: vi.fn(async () => ({ effect: 'allow', policyRevision: 1 })) } };
  let snapshot = { grants: [grant], revision: 1 };
  const relationships = { read: async () => snapshot,
    compareAndSwap: vi.fn(async (revision, next, committed) => {
      expect(revision).toBe(snapshot.revision);
      snapshot = next;
      committed();
    }) };
  const media = { stop: vi.fn() };
  const deps = { householdId, iam, relationships, media, clock: () => 20, designatedEnabled: true };
  const access = new operations.ResolveInstructionAccess(deps);
  const session = { sessionId: 'lesson', participantId: 'alex', householdId, state: 'active', revision: 1,
    plan: { activities: [{}] }, cursor: { activity: 0 }, runs: [{}] };
  const permit = async action => (await access.resolveInstructionAccess(guest, action, grant)).effect === 'allow';
  const sessions = new Sessions({ ...deps, store: { read: async () => session }, providers: new Map(),
    authorize: async (_, __, write) => !write && await permit('activity') && { observationOnly: true } });
  const revoke = id => new operations.RevokeInstructionAccess({ ...deps, sessions }).revokeInstructionAccess(guardian, id);
  return { grant, guardian, guest, revoke, relationships, sessions, session, permit, iam, media };
}

it('revocation precedes the next frame', async () => {
  const { grant, guest, revoke, relationships, sessions, session, permit, media } = setup();
  const standing = { appActivity: await permit('activity'), camera: await permit('watch') };
  const ctx = { identity: guest, householdId: 'home', observationOnly: true, endpointId: 'e', deny: vi.fn() };
  const frames = [];
  await sessions.observe(ctx, session.sessionId, frame => frames.push(frame));
  expect(frames).toHaveLength(1);
  sessions.leases.set(session.sessionId, { lease: { endpointId: 'e', actorId: 'teacher' }, cancel: vi.fn() });
  const receipt = await revoke('g');
  expect(await revoke('g')).toEqual(receipt);
  expect(relationships.compareAndSwap).toHaveBeenCalledTimes(1);
  await sessions.publish({ ...session, revision: 2 });
  await expect(sessions.observe(ctx, session.sessionId, () => {})).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(standing.appActivity).toBe(true);
  expect(standing.camera).toBe(false);
  expect(frames.slice(1)).toHaveLength(0);
  expect(sessions.leases.size).toBe(0);
  expect(ctx.deny).toHaveBeenCalled();
  expect(media.stop).toHaveBeenCalledWith(grant);
});

it('rechecks administrative authority and fails closed for strangers', async () => {
  const { revoke, relationships, iam, guardian, guest } = setup();
  await expect(revoke('missing')).rejects.toMatchObject({ code: 'instruct_denied' });
  iam.current.mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(revoke('g')).rejects.toMatchObject({ code: 'instruct_denied' });
  guardian.identity = guest;
  await expect(revoke('g')).rejects.toMatchObject({ code: 'instruct_denied' });
  expect(relationships.compareAndSwap).not.toHaveBeenCalled();
});

it('keeps an approved direction separate from course fields and one-time observation', async () => {
  const { grant, guest, iam } = setup();
  const row = { ...grant, condition: 'per-action', actions: [...grant.actions, 'direct', 'schedule', 'progress'] };
  const access = new operations.ResolveInstructionAccess({ householdId: 'home', iam, clock: () => 20,
    relationships: { read: async () => ({ revision: 1, grants: [row] }) }, designatedEnabled: true,
    oversight: { proof: () => true } });
  const decide = async required => (await access.resolveInstructionAccess(guest, required, grant, { sessionId: 's' })).effect;
  expect(await decide(grant.actions)).toBe('deny');
  expect(await decide([...grant.actions, 'direct'])).toBe('deny');
  expect(await decide(['identify', 'enrollment', 'schedule'])).toBe('deny');
});
