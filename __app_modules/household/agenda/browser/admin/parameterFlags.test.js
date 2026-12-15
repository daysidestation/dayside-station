import { describe, expect, it } from 'vitest';
import { parameterFlags } from './parameterFlags.js';

// An invented item type: an item-level enum with a default, a per-person enum without one.
const descriptor = {
  consumer: { id: 'item-type-a', version: 1 },
  parameterSchema: {
    item: { level: { type: 'enum', values: ['low', 'high'], default: 'low' } },
    perParticipant: { mode: { type: 'enum', values: ['plain', 'loud'] } },
  },
};
const editor = {
  parametersOf: (settings) => ({ item: settings.item || {}, perParticipant: settings.people || {} }),
};
const person = (id, kind, name) => ({ id, person: { kind, id: name.toLowerCase().replace(' ', '-') }, display: { name, avatar: null } });
const parent = person('user-parent-1', 'user', 'Parent 1');
const child = person('user-child-1', 'user', 'Child 1');
const guest = person('guest-guest-1', 'guest', 'Guest 1');

describe('parameterFlags', () => {
  it('flags nothing when every stored value is offered and everyone is here', () => {
    const setup = { settings: { item: { level: 'high' }, people: { 'user-parent-1': { mode: 'loud' } } } };
    expect(parameterFlags({ descriptor, editor, setup, people: [parent, child] })).toEqual({ degraded: [], dropped: [] });
  });

  it('flags a stale item value with the default it falls back to', () => {
    const setup = { settings: { item: { level: 'medium' }, people: {} } };
    const { degraded } = parameterFlags({ descriptor, editor, setup, people: [parent] });
    expect(degraded).toEqual([expect.objectContaining({ field: 'level', value: 'medium', fallback: 'low' })]);
    expect(degraded[0].text).toBe('Level: "medium" is no longer offered, so it plays "low".');
  });

  it("flags a stale per-person value: that person plays what anyone without one plays", () => {
    const setup = { settings: { item: {}, people: { 'user-child-1': { mode: 'whisper' } } } };
    const { degraded } = parameterFlags({ descriptor, editor, setup, people: [parent, child] });
    expect(degraded).toHaveLength(1);
    expect(degraded[0]).toMatchObject({ field: 'mode', person: 'Child 1', value: 'whisper' });
    expect(degraded[0].text).toBe('Mode for Child 1: "whisper" is no longer offered, so they get the usual setting.');
  });

  it('flags a setting the item type no longer has', () => {
    const setup = { settings: { item: { colour: 'red' }, people: {} } };
    const { degraded } = parameterFlags({ descriptor, editor, setup, people: [] });
    expect(degraded[0].text).toBe('Colour: no longer a setting, so it is ignored.');
  });

  it('flags a stored value for someone not on the list for the date, by name when known', () => {
    const setup = { settings: { item: {}, people: { 'guest-guest-1': { mode: 'loud' }, 'user-gone-1': { mode: 'plain' } } } };
    const { dropped, degraded } = parameterFlags({ descriptor, editor, setup, people: [parent], known: [parent, guest] });
    expect(degraded).toEqual([]);
    expect(dropped.map((flag) => flag.text)).toEqual([
      'Guest 1 has a saved setting but is not on the list for this date, so it is not used.',
      'Someone no longer on the list has a saved setting, so it is not used.',
    ]);
  });

  it('flags nothing without a schema or an editor view', () => {
    const setup = { settings: { item: { level: 'medium' } } };
    expect(parameterFlags({ descriptor: { consumer: descriptor.consumer }, editor, setup, people: [] })).toEqual({ degraded: [], dropped: [] });
    expect(parameterFlags({ descriptor, editor: {}, setup, people: [] })).toEqual({ degraded: [], dropped: [] });
  });

  it('a stale item value with no default is flagged as refused, not thrown', () => {
    const strict = { ...descriptor, parameterSchema: { item: { size: { type: 'integer', min: 1 } } } };
    const setup = { settings: { item: { size: 0 } } };
    const { degraded } = parameterFlags({ descriptor: strict, editor, setup, people: [] });
    expect(degraded).toEqual([expect.objectContaining({ field: 'size', value: 0 })]);
    expect(degraded[0].text).toBe('Size: 0 is not allowed, so this item will not launch until it is changed.');
  });
});
