import { describe, expect, it } from 'vitest';
import { ConsumerRegistryItemTypes } from './ConsumerRegistryItemTypes.mjs';

const consumer = {
  id: 'item-type-a', version: 1, schemaVersion: 2,
  remapParticipantKeys: ({ settings, keyMap }) => ({ modes: Object.fromEntries(Object.entries(settings.modes).map(([key, value]) => [keyMap[key] ?? key, value])) }),
  migrate: (parameters) => ({ ...parameters, schemaVersion: 2, item: { rounds: 1 }, perParticipant: Object.fromEntries(Object.entries(parameters.item.modes).map(([ref, mode]) => [ref, { mode }])) }),
};
const registry = { resolve: () => null, get: (ref) => (ref?.id === 'item-type-a' ? consumer : null) };

describe('ConsumerRegistryItemTypes.legacyParameters', () => {
  it('re-keys and migrates a binding\'s settings to the type\'s parameters, stamped with type and schema version', () => {
    const catalog = new ConsumerRegistryItemTypes({ registry });
    const out = catalog.legacyParameters({ itemType: { id: 'item-type-a', version: 1 }, settings: { modes: { 'user-child-1': 'image', 'slot-1': 'text' } }, keyMap: { 'user-child-1': 'user:child-1' } });
    expect(out).toEqual({ itemType: 'item-type-a', schemaVersion: 2, item: { rounds: 1 }, perParticipant: { 'user:child-1': { mode: 'image' } } });
  });

  it('is null for an unknown type or one with no schema', () => {
    const catalog = new ConsumerRegistryItemTypes({ registry: { resolve: () => null, get: () => ({ id: 'x', schemaVersion: 0 }) } });
    expect(catalog.legacyParameters({ itemType: { id: 'x', version: 1 }, settings: {}, keyMap: {} })).toBeNull();
    expect(new ConsumerRegistryItemTypes({ registry }).legacyParameters({ itemType: { id: 'nope', version: 1 }, settings: {}, keyMap: {} })).toBeNull();
  });
});
