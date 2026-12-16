import { describe, it, expect, vi } from 'vitest';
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
    expect(await s.load('home')).toEqual({ gates: [], triggers: [], invalid: [] });
    await s.save('home', { gates: [{ id: 'g.one', subject: { kind: 'household', id: 'home' }, name: 'One' }] });
    current = yaml.load(fs.readFileSync(file, 'utf8'));
    expect((await s.load('home')).gates[0].uniqueId).toBe('gate__g.one__household__home');
    expect(current.gates[0]).not.toHaveProperty('uniqueId');
  });

  const storeOver = (raw, logger) => new HouseholdExposureStore({
    configService: { reloadHouseholdAppConfig: () => raw, getHouseholdAppConfigPath: () => null }, logger,
  });

  it('reads a digit-only nfc uid that YAML loaded as a number', async () => {
    const raw = yaml.load('triggers:\n  - {location: hall, type: nfc, value: 1001, name: Tag}\n');
    expect(typeof raw.triggers[0].value).toBe('number');
    const exposure = await storeOver(raw).load('home');
    expect(exposure.triggers[0]).toMatchObject({ value: '1001', uniqueId: 'trigger__hall__nfc__1001' });
    expect(exposure.invalid).toEqual([]);
  });

  it('skips entries that still fail, logs them, and lists them in invalid', async () => {
    const logger = { warn: vi.fn() };
    const raw = {
      gates: [{ id: 'g.one', subject: { kind: 'household', id: 'home' }, name: 'One' }, { id: 'g.two', name: 'No subject' }],
      triggers: [{ location: 'hall', type: 'teleport', value: 'x', name: 'Bad type' }, { location: 'hall', type: 'barcode', value: 'ab', name: 'Ok' }],
    };
    const exposure = await storeOver(raw, logger).load('home');
    expect(exposure.gates.map(g => g.id)).toEqual(['g.one']);
    expect(exposure.triggers.map(t => t.value)).toEqual(['ab']);
    expect(exposure.invalid).toEqual([
      { index: 1, kind: 'gate', field: 'gates[1].subject.kind', reason: expect.any(String) },
      { index: 0, kind: 'trigger', field: 'triggers[0].type', reason: expect.any(String) },
    ]);
    expect(logger.warn).toHaveBeenCalledWith('home-assistant-bridge.exposure.invalid_entries', expect.objectContaining({ householdId: 'home' }));
  });

  it('reads a list that is not a list as nothing, and says so', async () => {
    const exposure = await storeOver({ gates: 'oops' }).load('home');
    expect(exposure).toEqual({ gates: [], triggers: [], invalid: [{ index: null, kind: 'gate', field: 'gates', reason: 'gates must be a list' }] });
  });

  it('stays strict on save: a number is not coerced and nothing is written', async () => {
    const getHouseholdAppConfigPath = vi.fn(() => '/nonexistent/never-written.yml');
    const s = new HouseholdExposureStore({ configService: { reloadHouseholdAppConfig: () => null, getHouseholdAppConfigPath } });
    await expect(s.save('home', { triggers: [{ location: 'hall', type: 'nfc', value: 1001, name: 'Tag' }] }))
      .rejects.toMatchObject({ code: 'INVALID_EXPOSURE', status: 400, field: 'triggers[0].value' });
    expect(getHouseholdAppConfigPath).not.toHaveBeenCalled();
  });

  it('warns only when a household\'s invalid entries change, not on every load', async () => {
    const logger = { warn: vi.fn() };
    let raw = { gates: [{ id: 'g.two', name: 'No subject' }] };
    const s = new HouseholdExposureStore({
      configService: { reloadHouseholdAppConfig: () => raw, getHouseholdAppConfigPath: () => null }, logger,
    });
    await s.load('home');
    await s.load('home');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    raw = { gates: [{ id: 'g.two', name: 'No subject' }], triggers: [{ location: 'hall', type: 'teleport', value: 'x', name: 'T' }] };
    await s.load('home');
    expect(logger.warn).toHaveBeenCalledTimes(2);
    await s.load('other');
    expect(logger.warn).toHaveBeenCalledTimes(3);
    raw = {};
    await s.load('home');
    raw = { gates: [{ id: 'g.two', name: 'No subject' }] };
    await s.load('home');
    expect(logger.warn).toHaveBeenCalledTimes(4);
  });
});
