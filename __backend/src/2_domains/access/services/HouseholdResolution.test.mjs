import { describe, expect, it } from 'vitest';
import { resolveHousehold } from './HouseholdResolution.mjs';

const strict = {
  mode: 'strict', originHouseholdId: null, credentialHouseholdId: null,
  configuredHouseholds: ['a', 'b'], singleHouseholdId: null, ingressKind: 'browser',
};

describe('resolveHousehold', () => {
  it('requires a mapped browser origin and refuses a mismatched credential', () => {
    expect(resolveHousehold({ ...strict, originHouseholdId: 'a' })).toBe('a');
    expect(() => resolveHousehold({ ...strict, credentialHouseholdId: 'a' })).toThrow();
    expect(() => resolveHousehold({ ...strict, originHouseholdId: 'a', credentialHouseholdId: 'b' })).toThrow();
    expect(() => resolveHousehold({ ...strict, originHouseholdId: 'foreign' })).toThrow();
  });

  it('selects a registered household from the verified credential on a shared service ingress', () => {
    expect(resolveHousehold({ ...strict, ingressKind: 'service', credentialHouseholdId: 'b' })).toBe('b');
    expect(() => resolveHousehold({ ...strict, ingressKind: 'service', credentialHouseholdId: 'foreign' })).toThrow();
    expect(() => resolveHousehold({ ...strict, ingressKind: 'service', originHouseholdId: 'a' })).toThrow();
  });

  it('observes the legacy fallback and restricts single mode to an explicit one-household ingress', () => {
    expect(resolveHousehold({ ...strict, mode: 'observe', fallbackHouseholdId: 'a' })).toBe('a');
    const single = { ...strict, mode: 'single', singleHouseholdId: 'a', configuredHouseholds: ['a'] };
    expect(resolveHousehold({ ...single, ingressKind: 'designated-single' })).toBe('a');
    expect(() => resolveHousehold(single)).toThrow();
    expect(() => resolveHousehold({ ...single, configuredHouseholds: ['a', 'b'], ingressKind: 'designated-single' })).toThrow();
  });
});
