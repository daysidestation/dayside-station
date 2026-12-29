import { expect, it } from 'vitest';
import { instructionFamilies, instructionScope, validRelationships } from './InstructionScope.mjs';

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
