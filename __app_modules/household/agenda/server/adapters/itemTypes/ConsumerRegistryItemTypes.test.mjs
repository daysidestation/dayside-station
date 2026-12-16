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

describe('ConsumerRegistryItemTypes.legacySettings', () => {
  const writer = {
    ...consumer,
    // As a real remapper does: a key mapped to null is dropped.
    remapParticipantKeys: ({ settings, keyMap }) => ({ ...settings, modes: Object.fromEntries(Object.entries(settings.modes).filter(([key]) => keyMap[key] !== null).map(([key, value]) => [keyMap[key] ?? key, value])) }),
    settingsOf: ({ parameters, settings }) => ({ ...settings, modes: Object.fromEntries(Object.entries(parameters.perParticipant).map(([ref, values]) => [ref, values.mode])) }),
  };
  const catalog = new ConsumerRegistryItemTypes({ registry: { resolve: () => null, get: () => writer } });

  it('writes the type\'s settings for the parameters, keyed by people entries; a ref with no entry is dropped', () => {
    const out = catalog.legacySettings({
      itemType: { id: 'item-type-a', version: 1 },
      parameters: { item: {}, perParticipant: { 'user:child-1': { mode: 'reader' }, 'user:gone': { mode: 'text' } } },
      settings: { modes: { 'user-child-1': 'image' } },
      keyMap: { 'user-child-1': 'user:child-1' },
    });
    expect(out).toEqual({ modes: { 'user-child-1': 'reader' } });
  });

  it('is null for a type that cannot write its settings', () => {
    expect(new ConsumerRegistryItemTypes({ registry }).legacySettings({ itemType: { id: 'item-type-a', version: 1 }, parameters: {}, settings: {}, keyMap: {} })).toBeNull();
  });
});

describe('ConsumerRegistryItemTypes.consumerOf', () => {
  const launcher = (version, extra = {}) => ({
    id: 'item-type-b', version, targets: [{ action: 'open', kind: 'app', appId: `app-${version}` }],
    describe: () => ({}), prepareSetup: async () => ({}), begin: async () => ({}), ...extra,
  });

  it('is the version the registry launches for a type (a retained older one is not), or null', async () => {
    const { ItemTypeRegistry } = await import('../../../../../../__capabilities/content-catalog/server/application/participants/ItemTypeRegistry.mjs');
    const real = new ItemTypeRegistry();
    real.register({ consumer: launcher(1), retainedOnly: true });
    real.register({ consumer: launcher(2) });
    const types = new ConsumerRegistryItemTypes({ registry: real });
    expect(types.consumerOf('item-type-b')).toEqual({ id: 'item-type-b', version: 2 });
    expect(types.consumerOf('nobody')).toBeNull();
    expect(new ConsumerRegistryItemTypes({ registry }).consumerOf('item-type-a')).toBeNull();
  });
});
