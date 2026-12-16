import { describe, it, expect } from 'vitest';
import { createExperienceCapabilities, legacyExperienceCapabilities, LEGACY_EXPERIENCE_CAPABILITIES } from './experienceCapabilities.mjs';

const CAPS = Object.freeze({ setup_versions: { flow_version: 3 } });

function logged() {
  const lines = [];
  return { lines, logger: { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }) } };
}

describe('experience capabilities', () => {
  it('reads a manifest\'s own capabilities and never falls back to its name', () => {
    const { lines, logger } = logged();
    const capabilitiesOf = createExperienceCapabilities({ logger });
    const [legacyId] = Object.keys(LEGACY_EXPERIENCE_CAPABILITIES);
    expect(capabilitiesOf({ id: legacyId, version: 1, capabilities: CAPS })).toEqual(CAPS);
    // A manifest that declares capabilities, even none, is read as declared.
    expect(capabilitiesOf({ id: legacyId, version: 1, capabilities: {} })).toEqual({});
    expect(lines).toEqual([]);
  });

  it('falls back to the name table for a manifest with no capabilities, logging once per manifest', () => {
    const { lines, logger } = logged();
    const capabilitiesOf = createExperienceCapabilities({ logger });
    for (const [id, expected] of Object.entries(LEGACY_EXPERIENCE_CAPABILITIES)) {
      expect(capabilitiesOf({ id, version: 1 })).toEqual(expected);
      expect(capabilitiesOf({ id, version: 1 })).toEqual(expected);
    }
    expect(capabilitiesOf({ id: Object.keys(LEGACY_EXPERIENCE_CAPABILITIES)[0], version: 2 })).toBeTruthy();
    expect(lines.map((line) => line.event)).toEqual(Array(Object.keys(LEGACY_EXPERIENCE_CAPABILITIES).length + 1).fill('party-games.capability.name_fallback'));
    expect(lines[0].data).toEqual({ experienceId: Object.keys(LEGACY_EXPERIENCE_CAPABILITIES)[0], version: 1 });
  });

  it('gives an unknown manifest without capabilities none, silently', () => {
    const { lines, logger } = logged();
    expect(createExperienceCapabilities({ logger })({ id: 'experience-z', version: 1 })).toEqual({});
    expect(lines).toEqual([]);
  });

  it('answers the data step with the capabilities a manifest that has none should carry', () => {
    const [id] = Object.keys(LEGACY_EXPERIENCE_CAPABILITIES);
    expect(legacyExperienceCapabilities({ document: { id, version: 1 } })).toEqual(LEGACY_EXPERIENCE_CAPABILITIES[id]);
    expect(legacyExperienceCapabilities({ document: { id: 'experience-z', version: 1 } })).toBeNull();
    expect(() => legacyExperienceCapabilities({ document: [] })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    // A copy: the caller may not change the table.
    const answer = legacyExperienceCapabilities({ document: { id } });
    answer.extra = true;
    expect(LEGACY_EXPERIENCE_CAPABILITIES[id]).not.toHaveProperty('extra');
  });
});
