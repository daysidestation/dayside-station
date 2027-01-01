import { expect, it } from 'vitest';
import { conversationScope, boundAdministrator, boundParticipant, instructionFamilies, instructionScope, validRelationships } from './InstructionScope.mjs';

const actor = { householdId: 'home', actor: { id: 'teacher' }, membership: { personId: 't' } };
const scope = { householdId: 'home', participantId: 'learner', resourceId: 'run', discipline: 'piano' };
const row = { ...scope, id: 'g', personId: 't', accountId: 'teacher', startsAt: 1, expiresAt: 10,
  effect: 'allow', condition: 'standing', actions: ['identify', 'enrollment'] };

it('requires a complete projection in a single grant and rejects a denied constituent', () => {
  const actions = ['identify', 'enrollment', 'progress'];
  const progress = { ...row, actions: ['progress'] };
  const all = { ...row, actions };
  const allows = grants => instructionScope(actor, grants, actions, scope, 1);
  expect(allows([row, progress])).toBe(false);
  expect(allows([all])).toBe(true);
  expect(allows([all, { ...progress, effect: 'deny' }])).toBe(false);
  expect(allows([{ ...progress, effect: 'deny' }, all])).toBe(false);
  expect(allows([all, { ...progress, participantId: 'other', effect: 'deny' }])).toBe(true);
});

it('validates literal actions in all seven families and refuses incomplete rules', () => {
  const names = Object.values(instructionFamilies).flat();
  expect(Object.keys(instructionFamilies)).toHaveLength(7);
  expect(new Set(names).size).toBe(names.length);
  const check = grants => validRelationships({ revision: 1, grants });
  expect(check([{ ...row, actions: names }]).revision).toBe(1);
  for (const patch of [{ actions: ['*'] }, { actions: ['/school'] }, { actions: [] }, { participantId: null },
    { expiresAt: 1 }, { extra: true }, { householdId: '' }]) expect(() => check([{ ...row, ...patch }])).toThrow();
  expect(() => check([row, row])).toThrow();
});

it('checks scheduled windows, expired and revoked rows, and denies all silent direction', () => {
  const scheduled = { ...row, condition: 'scheduled', window: { startsAt: 3, expiresAt: 7 } };
  const valid = patch => validRelationships({ revision: 3, grants: [{ ...scheduled, ...patch }] });
  expect(valid({}).grants).toEqual([scheduled]);
  expect(() => valid({ window: undefined })).toThrow();
  expect(() => valid({ window: { startsAt: 0, expiresAt: 6 } })).toThrow();
  expect(() => valid({ condition: 'unknown' })).toThrow();
  expect(() => valid({ revokedAt: 'yesterday' })).toThrow();
  expect([2, 3, 6, 7].map(now => instructionScope(actor, [scheduled], row.actions, scope, now))).toEqual([false, true, true, false]);
  expect(instructionScope(actor, [{ ...row, revokedAt: 2 }], row.actions, scope, 3)).toBe(false);
  for (const condition of ['standing', 'scheduled', 'accepted-session', 'participant-initiated', 'notify', 'per-action']) {
    const direct = { ...scheduled, condition, actions: ['direct'] };
    expect(instructionScope(actor, [direct], ['direct'], scope, 4)).toBe(false);
  }
});

it('requires one current adult participant account including its exact storage owner', () => {
  const member = { householdId: 'home', active: true, ageClass: 'adult', roles: ['member'], accountId: 'account',
    personId: 'person', storageKey: 'learner', revision: 2 };
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'account' }, membership: member,
    session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 10 }] };
  expect(boundParticipant(identity, 'home', [member], 9)).toBe(true);
  expect(boundParticipant(identity, 'home', [member], 10)).toBe(false);
  expect(boundParticipant(identity, 'foreign', [member], 9)).toBe(false);
  expect(boundParticipant(identity, 'home', [member, { ...member, accountId: 'x', personId: 'x' }], 9)).toBe(false);
  for (const patch of [{ ageClass: 'child' }, { active: false }, { roles: ['instruct-only'] }, { roles: ['admin'] },
    { storageKey: 'another' }, { personId: 'another' }, { revision: 3 }]) {
    expect(boundParticipant(identity, 'home', [{ ...member, ...patch }], 9)).toBe(false);
  }
});

it('admits only a uniquely bound signed adult administrator to the administrative media path', () => {
  const member = { householdId: 'home', personId: 'a', accountId: 'account', active: true,
    ageClass: 'adult', revision: 1, storageKey: 'profile', roles: ['admin'] };
  const identity = { householdId: 'home', actor: { id: 'account', kind: 'account' }, membership: member,
    session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 10 }] };
  expect(boundAdministrator(identity, 'home', [member], 1)).toBe(true);
  expect(boundAdministrator(identity, 'home', [member], 10)).toBe(false);
  expect(boundAdministrator(identity, 'home', [member, { ...member, personId: 'other', accountId: 'other' }], 1)).toBe(false);
  for (const patch of [{ ageClass: 'child' }, { revision: 2 }, { roles: ['instruct-only', 'admin'] }, { roles: ['member'] }]) {
    expect(boundAdministrator(identity, 'home', [{ ...member, ...patch }], 1)).toBe(false);
  }
});

it('resolves each media direction against the exact target with denial precedence', () => {
  const allow = action => ({ ...row, id: action, actions: [action] });
  const grants = ['invite', 'call', 'listen'].map(allow);
  grants.push({ ...allow('watch'), resourceId: 'other' }, { ...allow('present'), participantId: 'other' });
  expect(conversationScope(actor, grants, scope, 1)).toEqual({ listen: true, watch: false, present: false });
  grants.push({ ...allow('watch'), id: 'here' }, { ...allow('listen'), id: 'mute', effect: 'deny' });
  expect(conversationScope(actor, grants, scope, 1)).toEqual({ listen: false, watch: true, present: false });
  expect(conversationScope(actor, grants, scope, 10)).toBeNull();
});

it('requires explicit drop-in for this run, within the window and without a denial', () => {
  const invite = { ...row, actions: ['invite', 'call'] };
  const drop = { ...row, id: 'drop', actions: ['dropIn'], condition: 'scheduled', window: { startsAt: 3, expiresAt: 7 } };
  const auto = (now, ...grants) => conversationScope(actor, [invite, ...grants], scope, now)?.dropIn === true;
  expect(auto(4)).toBe(false);
  expect([2, 3, 6, 7].map(now => auto(now, drop))).toEqual([false, true, true, false]);
  expect(auto(4, { ...drop, resourceId: 'different' })).toBe(false);
  expect(auto(4, { ...drop, revokedAt: 3 })).toBe(false);
  expect(auto(4, drop, { ...drop, id: 'deny', effect: 'deny' })).toBe(false);
  expect(auto(1, { ...row, actions: ['dropIn'] })).toBe(true);
});
