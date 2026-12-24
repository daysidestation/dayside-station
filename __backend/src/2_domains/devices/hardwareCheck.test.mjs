import { describe, expect, it } from 'vitest';
import { matches, readChecklist } from './hardwareCheck.mjs';

describe('hardware check evidence', () => {
  it('needs every path to match', () => {
    const pedalling = { type: 'ant', deviceId: ['7', 7], 'data.rpm': { min: 1 } };
    expect(matches(pedalling, { type: 'ant', deviceId: 7, data: { rpm: 40 } })).toBe(true);
    expect(matches(pedalling, { type: 'ant', deviceId: 7, data: { rpm: 0 } })).toBe(false);
    expect(matches(pedalling, { type: 'ant', deviceId: 7 })).toBe(false);
  });
  it('finds one entry of a list that matches as a whole', () => {
    const connected = { devices: { address: 'A', connected: true } };
    expect(matches(connected, { devices: [{ address: 'B', connected: true }, { address: 'A', connected: true }] })).toBe(true);
    expect(matches(connected, { devices: [{ address: 'B', connected: true }, { address: 'A', connected: false }] })).toBe(false);
  });
  it('never takes an empty expectation, or a message of the wrong shape, as proof', () => {
    expect(matches({}, { a: 1 })).toBe(false);
    expect(matches({ a: { b: 1 } }, null)).toBe(false);
    expect(matches({ a: { min: 0 } }, { a: '5' })).toBe(false);
  });
});

describe('checklist', () => {
  it('leaves out what cannot be used', () => {
    const list = readChecklist([{ id: 'bike', name: 'Bike', do: 'Pedal', place: 'Garage', seen: { a: 1 } },
      { id: 'bike', name: 'Again', do: 'x' }, { id: 'no-instruction', name: 'x' }, null, { id: '../x', name: 'x', do: 'x' },
      { id: 'look', name: 'Screen', do: 'Look', seen: {} }]);
    expect(list.map(check => check.id)).toEqual(['bike', 'look']);
    expect(list[1]).toMatchObject({ place: 'Elsewhere', seen: null });
    expect(readChecklist(null)).toEqual([]);
  });
});
