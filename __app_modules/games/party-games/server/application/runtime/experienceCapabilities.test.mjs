import { describe, it, expect } from 'vitest';
import { createExperienceCapabilities, declaredExperienceCapabilities, createCapabilityItemTypes } from './experienceCapabilities.mjs';

const CAPS = Object.freeze({ setup_versions: { flow_version: 3 } });

function logged() {
  const lines = [];
  return { lines, logger: { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }) } };
}

describe('experience capabilities', () => {
  it('reads a manifest\'s own capabilities, silently', () => {
    const { lines, logger } = logged();
    const capabilitiesOf = createExperienceCapabilities({ logger });
    expect(capabilitiesOf({ id: 'experience-a', version: 1, capabilities: CAPS })).toEqual(CAPS);
    expect(capabilitiesOf({ id: 'experience-a', version: 1, capabilities: {} })).toEqual({});
    expect(lines).toEqual([]);
  });

  it.each([
    ['no capabilities key', {}, 'absent'],
    ['capabilities: null', { capabilities: null }, 'absent'],
    ['malformed capabilities', { capabilities: { clue_history: true } }, 'malformed'],
    ['capabilities that are not a map', { capabilities: ['history_policy'] }, 'malformed'],
  ])('reads %s as none, never by the manifest\'s name, warning once per manifest version', (_label, extra, reason) => {
    const { lines, logger } = logged();
    const capabilitiesOf = createExperienceCapabilities({ logger });
    // Even an id a game once had its behaviour by gets none.
    for (const id of ['experience-a', 'charades', 'jeopardy']) {
      expect(capabilitiesOf({ id, version: 1, ...extra })).toEqual({});
      expect(capabilitiesOf({ id, version: 1, ...extra })).toEqual({});
    }
    capabilitiesOf({ id: 'experience-a', version: 2, ...extra });
    expect(lines).toEqual([
      ...['experience-a', 'charades', 'jeopardy'].map((experienceId) => ({ event: 'party-games.capability.missing', data: { experienceId, version: 1, reason } })),
      { event: 'party-games.capability.missing', data: { experienceId: 'experience-a', version: 2, reason } },
    ]);
  });

  it('never throws on a manifest it cannot read', () => {
    const capabilitiesOf = createExperienceCapabilities();
    expect(capabilitiesOf(null)).toEqual({});
    expect(capabilitiesOf(undefined)).toEqual({});
    expect(capabilitiesOf({ capabilities: 'yes' })).toEqual({});
  });

  it('the answer cannot be changed by its caller', () => {
    const none = createExperienceCapabilities()({ id: 'experience-a', version: 1 });
    expect(Object.isFrozen(none)).toBe(true);
  });
});

describe('the data step\'s question', () => {
  it('a manifest with no capabilities, or null, declares none; one that declares any is left alone', () => {
    expect(declaredExperienceCapabilities({ document: { id: 'experience-a', version: 1 } })).toEqual({});
    expect(declaredExperienceCapabilities({ document: { id: 'experience-a', capabilities: null } })).toEqual({});
    expect(declaredExperienceCapabilities({ document: { id: 'experience-a', capabilities: CAPS } })).toBeNull();
    // Malformed ones are the author's to fix: the reader warns and treats them as none.
    expect(declaredExperienceCapabilities({ document: { id: 'experience-a', capabilities: { clue_history: true } } })).toBeNull();
    expect(() => declaredExperienceCapabilities({ document: [] })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(createCapabilityItemTypes().declaredExperienceCapabilities({ document: {} })).toEqual({});
  });
});
