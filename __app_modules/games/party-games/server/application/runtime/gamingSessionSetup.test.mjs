import { it, expect, describe } from 'vitest';
import { prepareGamingSessionSetup } from './gamingSessionSetup.mjs';

// An invented experience: what it gets comes only from the capabilities it declares.
const VERSIONS = { setup_versions: { flow_version: 2, input_version: 1 } };
const PRESENTATION = {
  per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['plain', 'spoken'] },
};

describe('setup versions', () => {
  it('persists the declared setup versions in fresh setup, over a client\'s value, without touching the request', () => {
    const request = { seats: [{ id: 'blue' }], setup: { teams: [{ id: 'blue' }], flow_version: 1 } };
    const { setup } = prepareGamingSessionSetup({ manifest: { id: 'experience-a', setup: { kind: 'teams' } }, capabilities: VERSIONS, request });
    expect(setup.flow_version).toBe(2);
    expect(setup.input_version).toBe(1);
    expect(request.setup).not.toHaveProperty('input_version');
    expect(request.setup.flow_version).toBe(1);
  });

  it('adds nothing to an experience that declares no versions', () => {
    expect(prepareGamingSessionSetup({ manifest: { id: 'other' }, capabilities: {}, request: {} }).setup).toEqual({});
    expect(prepareGamingSessionSetup({ manifest: { id: 'other' }, request: {} }).setup).toEqual({});
  });
});

describe('per-participant presentation', () => {
  const request = (picks) => ({ participants: [{ id: 'p1' }, { id: 'p2' }], setup: { picks } });
  const manifest = { id: 'experience-b', setup: { kind: 'individuals-or-teams' } };

  it('accepts a presentation covering every seat with the declared schema and modes', () => {
    const picks = { schema: 'picks/v1', by_participant: { p1: 'plain', p2: 'spoken' } };
    expect(prepareGamingSessionSetup({ manifest, capabilities: PRESENTATION, request: request(picks) }).setup.picks).toEqual(picks);
  });

  it.each([
    ['a mode the manifest does not declare', { schema: 'picks/v1', by_participant: { p1: 'plain', p2: 'image' } }],
    ['another schema', { schema: 'other/v1', by_participant: { p1: 'plain', p2: 'plain' } }],
    ['a seat left out', { schema: 'picks/v1', by_participant: { p1: 'plain' } }],
    ['a stranger', { schema: 'picks/v1', by_participant: { p1: 'plain', p2: 'plain', p3: 'plain' } }],
    ['no entries', { schema: 'picks/v1' }],
  ])('refuses %s', (_label, picks) => {
    expect(() => prepareGamingSessionSetup({ manifest, capabilities: PRESENTATION, request: request(picks) }))
      .toThrow(expect.objectContaining({ code: 'invalid_session_setup', message: expect.stringMatching(/presentation/i) }));
  });

  it('checks seats rather than participants when the session is seated', () => {
    const picks = { schema: 'picks/v1', by_participant: { red: 'spoken' } };
    const seated = { seats: [{ id: 'red' }], setup: { picks } };
    expect(prepareGamingSessionSetup({ manifest, capabilities: PRESENTATION, request: seated }).setup.picks).toEqual(picks);
  });

  it('leaves a field that no capability declares to the ruleset', () => {
    const picks = { schema: 'anything' };
    expect(prepareGamingSessionSetup({ manifest, capabilities: {}, request: request(picks) }).setup.picks).toEqual(picks);
  });
});
