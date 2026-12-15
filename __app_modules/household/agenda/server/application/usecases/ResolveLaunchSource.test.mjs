import { describe, it, expect } from 'vitest';
import { ResolveLaunchSource } from './ResolveLaunchSource.mjs';

const PEOPLE = ['user:parent-1', 'user:child-1', 'guest:guest-1'];
const name = (ref) => ref.slice(ref.indexOf(':') + 1);

/** Two invented item types: no code below knows either. */
const TYPES = {
  'item-type-a': {
    id: 'item-type-a', version: 1, schemaVersion: 1, resumable: false,
    parameterSchema: { perParticipant: { mode: { type: 'enum', values: ['x', 'y'], default: 'x' } } },
    participants: { requirement: 'required', min: 1, max: 8 },
    // Version 0 kept per-person modes in its own document.
    migrate: (parameters) => ({ itemType: 'item-type-a', schemaVersion: 1, item: {}, perParticipant: parameters.item.modes ?? {} }),
  },
  'item-type-b': {
    id: 'item-type-b', version: 2, schemaVersion: 1, resumable: true,
    parameterSchema: { item: { rounds: { type: 'integer', min: 1, max: 9, default: 3 } } },
    participants: { requirement: 'optional', min: 0, max: 4 },
    migrate: (parameters) => parameters,
  },
};

function entry({ itemType = 'item-type-a', parameters = null, audience = { all: true }, standing = PEOPLE, launchable = true } = {}) {
  return {
    householdId: 'home', seriesId: 'series-a', itemId: 'row-a', item: { uid: 'row-a', open: itemType }, action: 'open',
    standing, presence: { away: [], added: [] }, unnamed: [], audience,
    legacyParameters: parameters ? { itemType: { id: itemType, version: 1 }, parameters, keyMap: Object.fromEntries(standing.map((ref, i) => [`entry-${i + 1}`, ref])) } : null,
    source: { ref: 'agenda:series-a/plans/occ-2030-01-06', label: 'Sun Jan 6' },
    returnTo: { kind: 'content', content_id: 'agenda:series-a/plans/occ-2030-01-06', item_uid: 'row-a' },
    scope: { provider: 'agenda', id: 'series-a.occ-2030-01-06', revision: 1 },
    launchable,
  };
}

function useCase({ found = entry(), host = true, lines = [] } = {}) {
  return new ResolveLaunchSource({
    items: { read: async () => found },
    catalog: {
      describe: (target) => TYPES[target.type] ?? null,
      // Version-0 parameters are already keyed by reference in these fakes.
      rekeyLegacyParameters: ({ parameters }) => parameters,
    },
    directory: { display: async ({ refs }) => new Map(refs.filter((ref) => ref !== 'guest:gone').map((ref) => [ref, { name: name(ref), avatar: null }])) },
    resolveTarget: async ({ item }) => ({ type: item.open }),
    authorize: async () => host,
    logger: { warn: (event, data) => lines.push([event, data]), info() {}, debug: (event, data) => lines.push([event, data]) },
  });
}

const input = { householdId: 'home', occurrenceId: 'series-a/2030-01-06', itemId: 'row-a', action: 'open', viewer: { participant_id: 'parent-1' } };

describe('ResolveLaunchSource', () => {
  it('resolves an item of either invented type with no item-specific code', async () => {
    const a = await useCase().execute(input);
    expect(a.itemType).toEqual({ id: 'item-type-a', version: 1 });
    expect(a.participants.map((p) => p.ref)).toEqual(PEOPLE);
    expect(a.parameters.perParticipant['user:child-1']).toEqual({ mode: 'x' });

    const b = await useCase({ found: entry({ itemType: 'item-type-b', standing: PEOPLE.slice(0, 2) }) }).execute(input);
    expect(b.itemType).toEqual({ id: 'item-type-b', version: 2 });
    expect(b.parameters.item).toEqual({ rounds: 3 });
  });

  it('a stored value for someone not on this date (away, or a nameless seat) is dropped and the launch goes ahead', async () => {
    const lines = [];
    const found = entry({ parameters: { modes: { 'user:child-1': 'y', 'entry-9': 'y' } }, standing: PEOPLE.filter((ref) => ref !== 'user:child-1') });
    const source = await useCase({ found, lines }).execute(input);
    expect(source.participants.map((p) => p.ref)).not.toContain('user:child-1');
    expect(Object.keys(source.parameters.perParticipant)).not.toContain('user:child-1');
    expect(lines).toContainEqual(['agenda.launch.parameters_unmapped', { itemId: 'row-a', keys: ['user:child-1', 'entry-9'] }]);
  });

  it('a viewer without host authority is refused', async () => {
    await expect(useCase({ host: false }).execute(input)).rejects.toMatchObject({ code: 'authorization_denied' });
  });

  it('a list that is not the current meeting does not launch', async () => {
    await expect(useCase({ found: entry({ launchable: false }) }).execute(input)).rejects.toMatchObject({ code: 'agenda_not_launchable' });
  });

  it('an item no longer on the list does not launch', async () => {
    await expect(useCase({ found: null }).execute(input)).rejects.toMatchObject({ code: 'launch_not_found' });
  });

  it('a plain item resolves as a plain launch: its target passes through, with nobody seated', async () => {
    const result = await useCase({ found: entry({ itemType: 'not-a-type' }) }).execute(input);
    expect(result).toEqual({
      plain: true, action: 'open', target: { type: 'not-a-type' },
      source: { ref: 'agenda:series-a/plans/occ-2030-01-06', label: 'Sun Jan 6' },
      returnTo: { kind: 'content', content_id: 'agenda:series-a/plans/occ-2030-01-06', item_uid: 'row-a' },
    });
  });

  it('a plain item on a closed meeting launches nothing, like any item', async () => {
    const found = { ...entry({ itemType: 'not-a-type' }), closed: true };
    await expect(useCase({ found }).execute(input)).rejects.toMatchObject({ code: 'agenda_not_launchable', message: 'This meeting is closed' });
  });

  it('a plain item still needs host authority, and a stand-in list is no launch source', async () => {
    await expect(useCase({ found: entry({ itemType: 'not-a-type' }), host: false }).execute(input)).rejects.toMatchObject({ code: 'authorization_denied' });
    await expect(useCase({ found: entry({ itemType: 'not-a-type', launchable: false }) }).execute(input)).rejects.toMatchObject({ code: 'agenda_not_launchable' });
  });

  it('the planner check of a draft still refuses a plain item', async () => {
    const found = entry({ itemType: 'not-a-type' });
    await expect(useCase({ found }).resolveEntry({ entry: found, action: 'open', viewer: {} })).rejects.toMatchObject({ code: 'not_participant_item' });
  });

  it('a stale parameter launches with its default and is logged as degraded', async () => {
    const lines = [];
    const stale = { modes: { 'user:child-1': { mode: 'z' } } };
    const result = await useCase({ found: entry({ parameters: stale }), lines }).execute(input);
    expect(result.parameters.perParticipant['user:child-1']).toEqual({ mode: 'x' });
    expect(result.degraded).toHaveLength(1);
    expect(lines.map(([event]) => event)).toContain('agenda.launch.parameter_degraded');
  });

  it('stored parameters are migrated from version 0 and keep a valid value', async () => {
    const stored = { modes: { 'user:child-1': { mode: 'y' } } };
    const result = await useCase({ found: entry({ parameters: stored }) }).execute(input);
    expect(result.parameters).toMatchObject({ itemType: 'item-type-a', schemaVersion: 1, perParticipant: { 'user:child-1': { mode: 'y' }, 'user:parent-1': { mode: 'x' } } });
    expect(result.degraded).toEqual([]);
  });

  it('parameters stored for another item type are ignored and flagged', async () => {
    const found = entry({ parameters: { modes: {} } });
    found.legacyParameters.itemType = { id: 'item-type-b', version: 2 };
    const result = await useCase({ found }).execute(input);
    expect(result.degraded).toEqual([expect.objectContaining({ reason: 'item_type_mismatch' })]);
  });

  it('a person the directory no longer knows is dropped and logged; the rest launch (Review Focus 1)', async () => {
    const lines = [];
    const result = await useCase({ found: entry({ standing: [...PEOPLE, 'guest:gone'] }), lines }).execute(input);
    expect(result.participants.map((p) => p.ref)).toEqual(PEOPLE);
    expect(lines).toContainEqual(['agenda.participant.unresolved', { itemId: 'row-a', ref: 'guest:gone' }]);
  });

  it('an audience below the type minimum is a ValidationError on the item', async () => {
    const found = entry({ audience: { only: ['guest:gone'] } });
    await expect(useCase({ found }).execute(input)).rejects.toMatchObject({ name: 'ValidationError', field: 'audience' });
  });
});
