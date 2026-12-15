import { describe, expect, it } from 'vitest';
import { validateParameters } from './validateParameters.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';

const schema = Object.freeze({
  item: {
    rounds: { type: 'integer', min: 1, max: 10, default: 3 },
    mode: { type: 'enum', values: ['fast', 'slow'], default: 'fast' },
    title: { type: 'string', maxLength: 5 },
    timer: { type: 'boolean', default: false },
  },
  perParticipant: {
    level: { type: 'enum', values: ['easy', 'hard'], default: 'easy' },
    score: { type: 'integer', min: 0 },
  },
});

const set = (json) => ParameterSet.from({ itemType: 'item-type-a', schemaVersion: 1, item: {}, perParticipant: {}, ...json });

describe('validateParameters in edit mode', () => {
  it('passes a valid set through unchanged', () => {
    const input = set({ item: { rounds: 4, title: 'abc' }, perParticipant: { 'user:child-1': { level: 'hard' } } });
    const { parameters, degraded } = validateParameters(schema, input, { mode: 'edit' });
    expect(parameters.toPlain()).toEqual(input.toPlain());
    expect(degraded).toEqual([]);
  });

  it.each([
    [{ item: { rounds: 0 } }, 'parameters.item.rounds', 0],
    [{ item: { rounds: 11 } }, 'parameters.item.rounds', 11],
    [{ item: { rounds: 2.5 } }, 'parameters.item.rounds', 2.5],
    [{ item: { rounds: '3' } }, 'parameters.item.rounds', '3'],
    [{ item: { mode: 'medium' } }, 'parameters.item.mode', 'medium'],
    [{ item: { title: 'too long' } }, 'parameters.item.title', 'too long'],
    [{ item: { timer: 'yes' } }, 'parameters.item.timer', 'yes'],
    [{ item: { colour: 'red' } }, 'parameters.item.colour', 'red'],
    [{ perParticipant: { 'user:child-1': { level: 'expert' } } }, 'parameters.perParticipant.user:child-1.level', 'expert'],
    [{ perParticipant: { 'user:child-1': { score: -1 } } }, 'parameters.perParticipant.user:child-1.score', -1],
    [{ perParticipant: { 'guest:guest-1': { speed: 2 } } }, 'parameters.perParticipant.guest:guest-1.speed', 2],
  ])('refuses %j', (json, field, value) => {
    expect(() => validateParameters(schema, set(json), { mode: 'edit' })).toThrow(
      expect.objectContaining({ name: 'ValidationError', code: 'invalid_parameter', field, value }),
    );
  });

  it('accepts plain json and refuses any key when the schema has none', () => {
    expect(validateParameters({}, { schemaVersion: 0 }, { mode: 'edit' }).parameters.toPlain()).toEqual({ schemaVersion: 0, item: {}, perParticipant: {} });
    expect(() => validateParameters(undefined, { schemaVersion: 0, item: { a: 1 } }, { mode: 'edit' })).toThrow(expect.objectContaining({ field: 'parameters.item.a' }));
  });
});

describe('validateParameters in launch mode', () => {
  it('fills missing item keys with their defaults, not as degraded', () => {
    const { parameters, degraded } = validateParameters(schema, set({ item: { rounds: 5 } }), { mode: 'launch' });
    expect(parameters.item).toEqual({ rounds: 5, mode: 'fast', timer: false });
    expect(degraded).toEqual([]);
  });

  it('an invalid item value falls back to its default and is listed', () => {
    const { parameters, degraded } = validateParameters(schema, set({ item: { rounds: 40 } }), { mode: 'launch' });
    expect(parameters.item.rounds).toBe(3);
    expect(degraded).toEqual([{ field: 'parameters.item.rounds', value: 40, fallback: 3, reason: 'invalid_value' }]);
  });

  it('a stale per-person value launches with the declared default and is listed in degraded', () => {
    const { parameters, degraded } = validateParameters(
      schema,
      set({ perParticipant: { 'user:child-1': { level: 'expert' } } }),
      { mode: 'launch', participants: ['user:child-1'] },
    );
    expect(parameters.perParticipant).toEqual({ 'user:child-1': { level: 'easy' } });
    expect(degraded).toEqual([{ field: 'parameters.perParticipant.user:child-1.level', value: 'expert', fallback: 'easy', reason: 'invalid_value' }]);
  });

  it('a stale value with no default throws', () => {
    expect(() => validateParameters(schema, set({ item: { title: 'far too long' } }), { mode: 'launch' })).toThrow(
      expect.objectContaining({ code: 'invalid_parameter', field: 'parameters.item.title', value: 'far too long' }),
    );
  });

  it('a stale per-person value with no default is dropped and listed: the person takes what the item type gives everyone without a value', () => {
    const { parameters, degraded } = validateParameters(schema, set({ perParticipant: { 'user:child-1': { score: -3, level: 'hard' } } }), { mode: 'launch' });
    expect(parameters.perParticipant['user:child-1']).toEqual({ level: 'hard' });
    expect(degraded).toEqual([{ field: 'parameters.perParticipant.user:child-1.score', value: -3, reason: 'invalid_value' }]);
  });

  it('an unknown key is dropped and listed', () => {
    const { parameters, degraded } = validateParameters(schema, set({ item: { colour: 'red' } }), { mode: 'launch' });
    expect(parameters.item).not.toHaveProperty('colour');
    expect(degraded).toEqual([{ field: 'parameters.item.colour', value: 'red', reason: 'unknown_key' }]);
  });

  it('participants given: exactly those people, each filled from defaults', () => {
    const { parameters, degraded } = validateParameters(
      schema,
      set({ perParticipant: { 'user:parent-1': { level: 'hard' }, 'user:child-1': { level: 'hard', score: 2 } } }),
      { mode: 'launch', participants: ['user:child-1', 'guest:guest-1'] },
    );
    expect(parameters.perParticipant).toEqual({ 'guest:guest-1': { level: 'easy' }, 'user:child-1': { level: 'hard', score: 2 } });
    expect(degraded).toEqual([]);
  });

  it('never mutates its input', () => {
    const json = { schemaVersion: 1, item: { rounds: 40, colour: 'red' }, perParticipant: {} };
    const before = structuredClone(json);
    validateParameters(schema, json, { mode: 'launch' });
    expect(json).toEqual(before);
  });

  it('refuses an unknown mode', () => {
    expect(() => validateParameters(schema, set({}), { mode: 'other' })).toThrow();
  });
});
