import { describe, expect, it } from 'vitest';
import { createParameterEditorRegistry } from './ParameterEditor.js';

const entry = (id, version = 1) => ({
  itemType: { id, version },
  Panel: () => null,
  defaultSettings: () => ({}),
  remapParticipantKeys: ({ settings }) => settings,
  parametersOf: () => ({ item: {}, perParticipant: {} }),
});

describe('parameter editor registry', () => {
  it('resolves an editor by item-type id and version', () => {
    const a = entry('item-type-a');
    const registry = createParameterEditorRegistry([a, entry('item-type-b', 2)]);
    expect(registry.resolve({ id: 'item-type-a', version: 1 })).toBe(a);
    expect(registry.resolve({ id: 'item-type-b', version: 2 }).itemType.id).toBe('item-type-b');
  });

  it('answers null for another version, an unknown type or no type', () => {
    const registry = createParameterEditorRegistry([entry('item-type-a')]);
    expect(registry.resolve({ id: 'item-type-a', version: 2 })).toBeNull();
    expect(registry.resolve({ id: 'item-type-c', version: 1 })).toBeNull();
    expect(registry.resolve(null)).toBeNull();
  });

  it('refuses an incomplete or duplicate entry', () => {
    expect(() => createParameterEditorRegistry([{ ...entry('item-type-a'), Panel: null }])).toThrow();
    expect(() => createParameterEditorRegistry([{ ...entry('item-type-a'), parametersOf: undefined }])).toThrow();
    expect(() => createParameterEditorRegistry([entry('item-type-a'), entry('item-type-a')])).toThrow();
  });
});
