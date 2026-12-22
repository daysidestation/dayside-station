import { describe, expect, it } from 'vitest';
import { isSchoolConfigured, isSchoolLifecycleEnabled } from './schoolConfigured.mjs';

describe('isSchoolConfigured', () => {
  it('treats missing and explicitly disabled School as inactive', () => {
    expect(isSchoolConfigured(null)).toBe(false);
    expect(isSchoolConfigured({})).toBe(false);
    expect(isSchoolConfigured({ enabled: false })).toBe(false);
  });

  it('keeps legacy non-empty config active unless explicitly disabled', () => {
    expect(isSchoolConfigured({ lifecycle: { enabled: true } })).toBe(true);
    expect(isSchoolConfigured({ catalog: { exercise_library: { enabled: true } } })).toBe(true);
  });
});

describe('isSchoolLifecycleEnabled', () => {
  it('requires an enabled School lifecycle', () => {
    expect(isSchoolLifecycleEnabled(null)).toBe(false);
    expect(isSchoolLifecycleEnabled({ enabled: true })).toBe(false);
    expect(isSchoolLifecycleEnabled({ enabled: false, lifecycle: { enabled: true } })).toBe(false);
    expect(isSchoolLifecycleEnabled({ lifecycle: { enabled: true } })).toBe(true);
  });
});
