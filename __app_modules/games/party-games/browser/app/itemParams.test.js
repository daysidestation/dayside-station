import { describe, it, expect } from 'vitest';
import * as itemParams from './itemParams.js';
import { presentationFor, seatedParticipantIds, validClueModes } from './itemParams.js';

const PER_PERSON = { modes: [{ id: 'mode-a' }, { id: 'mode-b' }, { id: 'mode-c' }], default: 'mode-a', schema: 'per-person-test/v1' };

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
  it('reads item clue modes as a seed, dropping malformed ones', () => {
    expect(validClueModes({ clue_modes: { 'learner-a': 'mode-b', 'learner-b': 3 } })).toEqual({ 'learner-a': 'mode-b' });
    expect(validClueModes({ clue_modes: ['mode-b'] })).toEqual({});
    expect(validClueModes(undefined)).toEqual({});
  });
  it('derives seated ids the way the server does: seat ids, not member ids', () => {
    expect(seatedParticipantIds([{ id: 'learner-a', members: [{ id: 'x' }] }, { id: 'learner-b', members: [] }])).toEqual(['learner-a', 'learner-b']);
    expect(seatedParticipantIds([])).toEqual([]);
  });
});
