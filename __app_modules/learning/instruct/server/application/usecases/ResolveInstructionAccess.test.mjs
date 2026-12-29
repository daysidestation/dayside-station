import { expect, it, vi } from 'vitest';
import * as operations from '../access.mjs';

const membership = { householdId: 'home', accountId: 't', personId: 'teacher', active: true,
  ageClass: 'adult', roles: ['instruct-only'], revision: 1 };
const identity = { actor: { id: 't', kind: 'account' }, membership, householdId: 'home',
  session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
const target = { householdId: 'home', participantId: 'a', discipline: 'piano', resourceId: 'r' };
const grant = { ...target, accountId: 't', personId: 'teacher', actions: ['grade'], id: 'grade-a',
  effect: 'allow', startsAt: 10, expiresAt: 80, condition: 'standing' };
function fixture(grants = [grant], options = {}) {
  const iam = { current: () => true, members: () => [membership],
    accessService: { authorize: vi.fn(async () => ({ effect: 'allow', policyRevision: 1 })) } };
  const relationships = { read: vi.fn(async () => ({ revision: 1, grants })) };
  const service = new operations.ResolveInstructionAccess({ iam, relationships, designatedEnabled: true,
    householdId: 'home', clock: () => 10, ...options });
  return { iam, relationships, service, decide: async (participantId, discipline, action) =>
    (await service.resolveInstructionAccess(identity, action, { ...target, participantId, discipline })).effect };
}

it('does not union unrelated grants', async () => {
  const { decide } = fixture([grant, { ...grant, id: 'other', participantId: 'b', discipline: 'fitness', actions: ['identify'] }]);
  expect(await decide('a', 'piano', 'grade')).toBe('allow');
  expect(await decide('b', 'piano', 'grade')).toBe('deny');
  expect(await decide('a', 'fitness', 'grade')).toBe('deny');
});

it('refuses an address as a guest operation before IAM or storage', async () => {
  const { iam, relationships, decide } = fixture();
  for (const action of ['/api/v1/admin', 'school/teacher', 'https://invalid.test', 'topic', 'constructor', 'instruct.sessions.write']) {
    expect(await decide('a', 'piano', action)).toBe('deny');
  }
  expect(relationships.read).not.toHaveBeenCalled();
  expect(iam.accessService.authorize).not.toHaveBeenCalled();
});

it('checks exact binding, validity, explicit denials and installation switch', async () => {
  for (const patch of [{ accountId: 'b' }, { personId: 'other' }, { householdId: 'other' }, { resourceId: 'other' },
    { startsAt: 11 }, { expiresAt: 10 }, { condition: 'scheduled' }]) {
    expect(await fixture([{ ...grant, ...patch }]).decide('a', 'piano', 'grade')).toBe('deny');
  }
  expect(await fixture([grant, { ...grant, id: 'no', effect: 'deny' }]).decide('a', 'piano', 'grade')).toBe('deny');
  expect(await fixture([grant], { designatedEnabled: false }).decide('a', 'piano', 'grade')).toBe('deny');
  for (const members of [[], [membership, { ...membership, personId: 'other' }], [{ ...membership, revision: 2 }]]) {
    const { iam, decide } = fixture();
    iam.members = () => members;
    expect(await decide('a', 'piano', 'grade')).toBe('deny');
  }
});

it('honors IAM refusal and protects private records from ordinary standing grants', async () => {
  const { iam, decide } = fixture([{ ...grant, actions: ['grade', 'biometrics', 'recordings', 'submissions'] }]);
  for (const action of ['biometrics', 'recordings', 'submissions']) expect(await decide('a', 'piano', action)).toBe('deny');
  iam.accessService.authorize.mockResolvedValue({ effect: 'deny', policyRevision: 1 });
  expect(await decide('a', 'piano', 'grade')).toBe('deny');
});
