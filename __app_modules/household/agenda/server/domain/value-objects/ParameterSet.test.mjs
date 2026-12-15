import { describe, expect, it } from 'vitest';
import { ParameterSet, UNSET } from './ParameterSet.mjs';

const base = () => ParameterSet.from({
  itemType: 'item-type-a',
  schemaVersion: 2,
  item: { rounds: 3, mode: 'fast' },
  perParticipant: { 'user:child-1': { level: 'easy', hints: true }, 'user:parent-1': { level: 'hard' } },
});

describe('ParameterSet', () => {
  it('from and toPlain round-trip; itemType is omitted when absent', () => {
    const json = base().toPlain();
    expect(ParameterSet.from(json).toPlain()).toEqual(json);
    expect(ParameterSet.from({ schemaVersion: 0, item: {} }).toPlain()).toEqual({ schemaVersion: 0, item: {}, perParticipant: {} });
    expect(ParameterSet.empty({ itemType: 'item-type-b', schemaVersion: 1 }).toPlain()).toEqual({ itemType: 'item-type-b', schemaVersion: 1, item: {}, perParticipant: {} });
  });

  it('ParameterSet merge with unset, and canonical keys', () => {
    const merged = base().merge({
      item: { rounds: 5, mode: { $unset: true } },
      perParticipant: { 'user:parent-1': { level: UNSET }, 'guest:guest-1': { level: 'easy' }, 'user:child-1': { hints: false } },
    });
    expect(merged.toPlain()).toEqual({
      itemType: 'item-type-a',
      schemaVersion: 2,
      item: { rounds: 5 },
      perParticipant: { 'guest:guest-1': { level: 'easy' }, 'user:child-1': { hints: false, level: 'easy' } },
    });
    // Canonical: keys written in one order whatever order they came in.
    expect(Object.keys(merged.toPlain().perParticipant)).toEqual(['guest:guest-1', 'user:child-1']);
    expect(Object.keys(merged.toPlain().perParticipant['user:child-1'])).toEqual(['hints', 'level']);
    expect(JSON.stringify(ParameterSet.from({ schemaVersion: 0, item: { b: 1, a: 2 } }).toPlain())).toBe(JSON.stringify(ParameterSet.from({ schemaVersion: 0, item: { a: 2, b: 1 } }).toPlain()));
  });

  it('merge takes a ParameterSet overlay, unsets included, and keeps itemType and schemaVersion', () => {
    const overlay = ParameterSet.from({ itemType: 'item-type-b', schemaVersion: 9, item: { rounds: { $unset: true } } });
    expect(overlay.toPlain().item).toEqual({ rounds: { $unset: true } });
    const merged = base().merge(overlay);
    expect(merged.itemType).toBe('item-type-a');
    expect(merged.schemaVersion).toBe(2);
    expect(merged.item).toEqual({ mode: 'fast' });
  });

  it('forParticipants keeps only those people', () => {
    expect(Object.keys(base().forParticipants(['user:child-1', 'guest:guest-1']).perParticipant)).toEqual(['user:child-1']);
  });

  it('refuses a perParticipant key that is not a participant ref', () => {
    expect(() => ParameterSet.from({ schemaVersion: 0, perParticipant: { 'anon:x:0': { level: 'easy' } } })).toThrow(
      expect.objectContaining({ name: 'ValidationError', code: 'invalid_participant_ref', field: 'parameters.perParticipant.anon:x:0' }),
    );
    expect(() => base().merge({ perParticipant: { nobody: {} } })).toThrow(expect.objectContaining({ code: 'invalid_participant_ref' }));
  });

  it.each([
    [{ schemaVersion: -1 }],
    [{ schemaVersion: 1.5 }],
    [{ schemaVersion: 0, item: [] }],
    [{ schemaVersion: 0, item: { a: { b: 1 } } }],
    [{ schemaVersion: 0, perParticipant: { 'user:child-1': 'x' } }],
    [{ schemaVersion: 0, itemType: 7 }],
    ['text'],
  ])('refuses a malformed set %j', (json) => {
    expect(() => ParameterSet.from(json)).toThrow(expect.objectContaining({ code: 'invalid_parameters' }));
  });

  it('is deeply frozen and never shares its input', () => {
    const json = { schemaVersion: 0, item: { a: 1 }, perParticipant: { 'user:child-1': { b: 2 } } };
    const set = ParameterSet.from(json);
    json.item.a = 99;
    expect(set.item.a).toBe(1);
    expect(Object.isFrozen(set)).toBe(true);
    expect(Object.isFrozen(set.item)).toBe(true);
    expect(Object.isFrozen(set.perParticipant['user:child-1'])).toBe(true);
    expect(Object.isFrozen(UNSET)).toBe(true);
  });
});
