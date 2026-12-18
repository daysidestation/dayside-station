import { it, expect } from 'vitest';
import { addReflexBallPolicy } from '../../../../tools/scripts/migrate-fitness-reflex-ball-policy.mjs';
import { INSTALLED_STATE_GATES_POLICY } from '../../../../__backend/src/5_composition/modules/installedStateGatesPolicy.mjs';

const household = (revision = 47) => {
  const raw = structuredClone(INSTALLED_STATE_GATES_POLICY);
  delete raw.entitlements['fitness.reflex-ball'];
  raw.policy_revision = revision;
  raw.entitlements['custom.capability'] = { gate: 'school.day-complete', failure_posture: 'fail_open' };
  return raw;
};

it('adds only the Reflex Ball entitlement (the Skyline games\' school-day gate) and bumps the authored revision', () => {
  const original = household(47);
  const result = addReflexBallPolicy(original);
  expect(result.entitlements['fitness.reflex-ball']).toEqual({ gate: 'school.day-complete', failure_posture: 'fail_closed' });
  expect(result.policy_revision).toBe(48);
  expect(result.entitlements['custom.capability']).toEqual(original.entitlements['custom.capability']);
  expect(original.entitlements['fitness.reflex-ball']).toBeUndefined();
  expect(addReflexBallPolicy(result)).toEqual(result);
});

it('refuses a household policy without the school-day gate, and never overwrites a different entry', () => {
  const noGate = household();
  delete noGate.gates['school.day-complete'];
  expect(() => addReflexBallPolicy(noGate)).toThrow(/school.day-complete/);
  const clash = household();
  clash.entitlements['fitness.reflex-ball'] = { gate: 'other', failure_posture: 'fail_open' };
  expect(() => addReflexBallPolicy(clash)).toThrow(/conflict/i);
});
