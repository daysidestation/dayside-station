import { describe, expect, it } from 'vitest';
import { createTriggerApiRouter } from './triggerApi.mjs';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const start = loadFile => createTriggerApiRouter({
  deviceServices: { deviceService: { get: () => null } }, wakeAndLoadService: { execute: async () => ({ ok: true }) },
  contentIdResolver: { resolve: () => null }, broadcast() {}, loadFile, saveFile() {}, logger: quiet,
});

describe('the trigger configuration at the start', () => {
  it('says that it was read, also in a house without one', () => {
    expect(start(() => null).triggerConfigKnown).toBe(true);
  });

  it('says that it could not be read, and is not taken for a house without readers', () => {
    const { triggerConfigKnown, triggerConfig } = start(name => {
      if (name.startsWith('triggers/sources')) throw new Error('not YAML');
      return null;
    });
    expect(triggerConfigKnown).toBe(false);
    expect(triggerConfig.nfc.locations).toEqual({});
  });
});
