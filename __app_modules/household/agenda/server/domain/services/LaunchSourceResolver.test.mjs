import { describe, expect, it } from 'vitest';
import { LaunchSourceResolver, resolveLaunchSource } from './LaunchSourceResolver.mjs';

const display = new Map([
  ['user:parent-1', { name: 'Parent One', avatar: 'p1.png' }],
  ['user:child-1', { name: 'Child One', avatar: 'c1.png' }],
  ['guest:guest-1', { name: 'Guest One', avatar: null }],
]);

const descriptor = (overrides = {}) => ({
  id: 'item-type-a',
  schemaVersion: 2,
  parameterSchema: {
    item: { rounds: { type: 'integer', min: 1, max: 10, default: 3 } },
    perParticipant: { level: { type: 'enum', values: ['easy', 'hard'], default: 'easy' } },
  },
  participants: { requirement: 'required', min: 1, max: 3 },
  migrate: (json, from) => ({ ...json, item: { rounds: json.item.turns * from } }),
  ...overrides,
});

const item = (overrides = {}) => ({
  itemId: 'once-a1',
  action: 'play',
  source: { ref: 'agenda:series-a/2030-01-06', label: 'Item A' },
  returnTo: '/agenda',
  standing: ['user:parent-1', 'user:child-1'],
  presence: { away: [], added: [] },
  audience: { all: true },
  parameters: null,
  ...overrides,
});

describe('resolveLaunchSource', () => {
  it('resolves the people, their display and defaulted parameters', () => {
    const result = resolveLaunchSource({ item: item({ presence: { away: ['user:parent-1'], added: ['guest:guest-1'] } }), descriptor: descriptor(), display });
    expect(result).toEqual({
      source: { ref: 'agenda:series-a/2030-01-06', label: 'Item A' },
      participants: [
        { ref: 'user:child-1', display: { name: 'Child One', avatar: 'c1.png' } },
        { ref: 'guest:guest-1', display: { name: 'Guest One', avatar: null } },
      ],
      parameters: {
        itemType: 'item-type-a',
        schemaVersion: 2,
        item: { rounds: 3 },
        perParticipant: { 'guest:guest-1': { level: 'easy' }, 'user:child-1': { level: 'easy' } },
      },
      degraded: [],
      warnings: [],
      returnTo: '/agenda',
    });
  });

  it('a dangling ref is dropped with a warning and the item still launches', () => {
    const result = resolveLaunchSource({ item: item({ presence: { away: [], added: ['guest:guest-9'] } }), descriptor: descriptor(), display });
    expect(result.participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-1']);
    expect(result.warnings).toEqual([{ code: 'participant_unresolved', ref: 'guest:guest-9' }]);
  });

  it('below the minimum is a ValidationError on the item', () => {
    expect(() => resolveLaunchSource({ item: item({ audience: { only: ['user:child-1'] } }), descriptor: descriptor({ participants: { requirement: 'required', min: 2, max: 4 } }), display })).toThrow(
      expect.objectContaining({ name: 'ValidationError', code: 'participants_out_of_range', field: 'audience' }),
    );
    // Dropping a dangling ref can take the count below the minimum too.
    expect(() => resolveLaunchSource({ item: item({ standing: ['user:child-9'] }), descriptor: descriptor(), display })).toThrow(
      expect.objectContaining({ code: 'participants_out_of_range' }),
    );
  });

  it('above the maximum is a ValidationError on the item', () => {
    expect(() => resolveLaunchSource({ item: item({ presence: { away: [], added: ['guest:guest-1'] } }), descriptor: descriptor({ participants: { requirement: 'optional', min: 0, max: 2 } }), display })).toThrow(
      expect.objectContaining({ code: 'participants_out_of_range', field: 'audience' }),
    );
  });

  it('parameters for a different item type are ignored and flagged', () => {
    const result = resolveLaunchSource({ item: item({ parameters: { itemType: 'item-type-b', schemaVersion: 2, item: { rounds: 9 } } }), descriptor: descriptor(), display });
    expect(result.parameters.item).toEqual({ rounds: 3 });
    expect(result.parameters.itemType).toBe('item-type-a');
    expect(result.degraded).toEqual([{ field: 'parameters', reason: 'item_type_mismatch', value: 'item-type-b' }]);
  });

  it('migrates from an older schemaVersion', () => {
    const result = resolveLaunchSource({ item: item({ parameters: { itemType: 'item-type-a', schemaVersion: 1, item: { turns: 4 } } }), descriptor: descriptor(), display });
    expect(result.parameters).toMatchObject({ schemaVersion: 2, item: { rounds: 4 } });
    expect(result.degraded).toEqual([]);
  });

  it('parameters from a newer schemaVersion are ignored and flagged', () => {
    const result = resolveLaunchSource({ item: item({ parameters: { schemaVersion: 3, item: { rounds: 9 } } }), descriptor: descriptor(), display });
    expect(result.parameters.item).toEqual({ rounds: 3 });
    expect(result.degraded).toEqual([{ field: 'parameters', reason: 'schema_version_ahead', value: 3 }]);
  });

  it('parameters for an absent person are ignored', () => {
    const result = resolveLaunchSource({
      item: item({ presence: { away: ['user:parent-1'], added: [] }, parameters: { schemaVersion: 2, item: {}, perParticipant: { 'user:parent-1': { level: 'bogus' }, 'user:child-1': { level: 'hard' } } } }),
      descriptor: descriptor(),
      display,
    });
    expect(result.parameters.perParticipant).toEqual({ 'user:child-1': { level: 'hard' } });
    expect(result.degraded).toEqual([]);
  });

  it('a stale value launches with its default through the class wrapper too', () => {
    const resolver = new LaunchSourceResolver();
    const result = resolver.resolve(item({ parameters: { schemaVersion: 2, item: { rounds: 99 } } }), descriptor(), display);
    expect(result.parameters.item.rounds).toBe(3);
    expect(result.degraded).toEqual([{ field: 'parameters.item.rounds', value: 99, fallback: 3, reason: 'invalid_value' }]);
  });

  it('an item that takes nobody launches with no participants', () => {
    const result = resolveLaunchSource({ item: item(), descriptor: descriptor({ participants: { requirement: 'none' } }), display });
    expect(result.participants).toEqual([]);
    expect(result.parameters.perParticipant).toEqual({});
  });
});
