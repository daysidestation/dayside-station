import { describe, it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import yaml from 'js-yaml';
import { HouseholdExposureStore } from './HouseholdExposureStore.mjs';

describe('HouseholdExposureStore', () => {
  it('reads normalized exposure and writes through the registry path', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-exp-'));
    const file = path.join(dir, 'config.yml');
    let current = null;
    const configService = {
      reloadHouseholdAppConfig: () => current,
      getHouseholdAppConfigPath: (_hid, app) => (app === 'home-assistant-bridge' ? file : null),
    };
    const s = new HouseholdExposureStore({ configService });
    expect(await s.load('home')).toEqual({ gates: [], triggers: [] });
    await s.save('home', { gates: [{ id: 'g.one', subject: { kind: 'household', id: 'home' }, name: 'One' }] });
    current = yaml.load(fs.readFileSync(file, 'utf8'));
    expect((await s.load('home')).gates[0].uniqueId).toBe('gate__g.one__household__home');
    expect(current.gates[0]).not.toHaveProperty('uniqueId');
  });
});
