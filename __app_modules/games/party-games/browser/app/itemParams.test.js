import { describe, it, expect } from 'vitest';
import * as itemParams from './itemParams.js';
import { presentationFor, seatedParticipantIds, seededPresentationModes, validPresentationModes } from './itemParams.js';
import { EXPERIENCE_REGISTRY } from './experienceRegistry.js';

const PER_PERSON = { itemParam: 'picks', modes: [{ id: 'mode-a' }, { id: 'mode-b' }, { id: 'mode-c' }], default: 'mode-a', schema: 'per-person-test/v1' };

describe('item params and lobby presentation', () => {
  it('reads no seating from item params: players are picked in the lobby', () => {
    expect(itemParams.launchFromParams).toBeUndefined();
  });
  it('builds a presentation covering every seated id, with the default for anyone unpicked', () => {
    expect(presentationFor({ 'learner-a': 'mode-b', 'learner-b': 'mode-c', ghost: 'mode-c' }, ['adult-a', 'learner-a', 'learner-b'], PER_PERSON))
      .toEqual({ schema: 'per-person-test/v1', by_participant: { 'adult-a': 'mode-a', 'learner-a': 'mode-b', 'learner-b': 'mode-c' } });
  });
  it('treats a mode the experience does not declare as the default', () => {
    expect(presentationFor({ 'learner-a': 'video' }, ['learner-a'], PER_PERSON).by_participant).toEqual({ 'learner-a': 'mode-a' });
  });
  it('always covers the seats, so a definition\'s own lists are never needed for a new game', () => {
    expect(presentationFor({}, ['team_1', 'team_2'], PER_PERSON).by_participant).toEqual({ team_1: 'mode-a', team_2: 'mode-a' });
    expect(presentationFor(undefined, [], PER_PERSON).by_participant).toEqual({});
  });
  it('reads the item param the experience declares as a seed, dropping malformed ones', () => {
    expect(validPresentationModes({ picks: { 'learner-a': 'mode-b', 'learner-b': 3 } }, PER_PERSON)).toEqual({ 'learner-a': 'mode-b' });
    expect(validPresentationModes({ picks: ['mode-b'] }, PER_PERSON)).toEqual({});
    expect(validPresentationModes(undefined, PER_PERSON)).toEqual({});
    // Another key, or an experience that presents nothing per person, seeds nothing.
    expect(validPresentationModes({ other: { 'learner-a': 'mode-b' } }, PER_PERSON)).toEqual({});
    expect(validPresentationModes({ picks: { 'learner-a': 'mode-b' } }, null)).toEqual({});
  });
  it('starts each person from the household\'s mode, which the launch can override', () => {
    const config = { per_person: { picks: { 'learner-a': 'mode-b', 'learner-b': 'mode-c' }, other: { 'learner-a': 'mode-c' } } };
    expect(seededPresentationModes(config, null, PER_PERSON)).toEqual({ 'learner-a': 'mode-b', 'learner-b': 'mode-c' });
    expect(seededPresentationModes(config, { picks: { 'learner-a': 'mode-a' } }, PER_PERSON)).toEqual({ 'learner-a': 'mode-a', 'learner-b': 'mode-c' });
    expect(seededPresentationModes({}, undefined, PER_PERSON)).toEqual({});
    expect(seededPresentationModes(config, null, null)).toEqual({});
  });
  // Pins what the shell did before the key moved to the experience's declaration.
  it('the per-person presentations the experiences declare are unchanged', () => {
    const declared = Object.fromEntries(Object.entries(EXPERIENCE_REGISTRY)
      .filter(([, entry]) => entry.shell?.perParticipantPresentation)
      .map(([id, entry]) => [id, entry.shell.perParticipantPresentation]));
    expect(declared).toEqual({
      'charades-stage': {
        label: 'Clues', itemParam: 'clue_modes',
        modes: [{ id: 'text', label: 'Words' }, { id: 'reader', label: 'Read to me' }, { id: 'image', label: 'Pictures' }],
        default: 'text', setupField: 'charades_presentation', schema: 'charades-presentation/v1',
      },
    });
  });
  it('derives seated ids the way the server does: seat ids, not member ids', () => {
    expect(seatedParticipantIds([{ id: 'learner-a', members: [{ id: 'x' }] }, { id: 'learner-b', members: [] }])).toEqual(['learner-a', 'learner-b']);
    expect(seatedParticipantIds([])).toEqual([]);
  });
});
