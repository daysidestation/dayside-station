import { describe, it, expect } from 'vitest';
import { validExperienceCapabilities } from './manifestCapabilities.mjs';

describe('experience manifest capabilities', () => {
  it('accepts the declared shapes, none at all, and capabilities this build does not know', () => {
    expect(validExperienceCapabilities({})).toBe(true);
    expect(validExperienceCapabilities({
      history_policy: { legacy_setup_field: 'old_policy' },
      clue_history: { setup_field: 'played_ids' },
      per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['plain', 'spoken'] },
      setup_versions: { flow_version: 2 },
    })).toBe(true);
    expect(validExperienceCapabilities({ history_policy: true })).toBe(true);
    expect(validExperienceCapabilities({ later_capability: { any: 'shape' } })).toBe(true);
  });

  it.each([
    ['null', null],
    ['not a map', ['history_policy']],
    ['a history policy that is neither true nor a field', { history_policy: 'yes-please' }],
    ['a clue history without its field', { clue_history: true }],
    ['a presentation without modes', { per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: [] } }],
    ['a presentation with a repeated mode', { per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['a', 'a'] } }],
    ['a presentation without a schema', { per_participant_presentation: { setup_field: 'picks', modes: ['a'] } }],
    ['a setup version that is not a positive integer', { setup_versions: { flow_version: 1.5 } }],
    ['a setup version on a bad field', { setup_versions: { 'Flow Version': 1 } }],
  ])('refuses %s', (_label, capabilities) => {
    expect(validExperienceCapabilities(capabilities)).toBe(false);
  });
});
