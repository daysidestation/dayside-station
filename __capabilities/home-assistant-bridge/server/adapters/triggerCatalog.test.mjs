import { describe, it, expect } from 'vitest';
import { flattenTriggerCatalog } from './triggerCatalog.mjs';

// The shape buildTriggerRegistry returns, built by hand.
const registry = {
  nfc: {
    locations: { livingroom: { target: 'tv' }, kitchen: { target: 'speaker' } },
    tags: {
      '04a1': { global: { note: 'Bedtime story', plex: 1 }, overrides: { kitchen: { plex: 2 } } },
      '04b2': { global: { plex: 3 }, overrides: {} },
    },
  },
  state: {
    locations: {
      livingroom: { target: 'tv', auth_token: null, states: { on: { action: 'wake' }, off: { note: 'Lights out' } } },
    },
  },
  barcode: { locations: { kitchen: { target: 'speaker' } } },
  voice: { locations: { livingroom: { target: 'tv' } } },
  phone: {},
  responses: {},
  endpoints: {},
};

describe('flattenTriggerCatalog', () => {
  it('lists every nfc tag at every reader, and every state value per location, sorted', () => {
    expect(flattenTriggerCatalog(registry)).toEqual([
      { location: 'kitchen', type: 'nfc', value: '04b2', label: '04b2' },
      { location: 'kitchen', type: 'nfc', value: '04a1', label: 'Bedtime story' },
      { location: 'livingroom', type: 'nfc', value: '04b2', label: '04b2' },
      { location: 'livingroom', type: 'nfc', value: '04a1', label: 'Bedtime story' },
      { location: 'livingroom', type: 'state', value: 'off', label: 'Lights out' },
      { location: 'livingroom', type: 'state', value: 'on', label: 'on' },
    ]);
  });

  it('lists nothing for barcode and voice, whose values cannot be enumerated', () => {
    expect(flattenTriggerCatalog(registry).some(c => c.type === 'barcode' || c.type === 'voice')).toBe(false);
  });

  it('treats a missing or partial registry as empty', () => {
    expect(flattenTriggerCatalog(undefined)).toEqual([]);
    expect(flattenTriggerCatalog({ nfc: { locations: { livingroom: {} } } })).toEqual([]);
  });
});
