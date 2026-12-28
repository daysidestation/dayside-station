import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAudioMixModule } from './composition.mjs';

it('keeps one mix for both screens of a device, and tells both pages', async () => {
  const basePath = mkdtempSync(join(tmpdir(), 'mix-'));
  const told = [];
  const mix = createAudioMixModule({ logger: {}, eventBus: { broadcast: (topic, { mix }) => told.push([topic, mix.channels.master.level]) },
    configService: { getHouseholdPath: () => basePath, getHouseholdAppConfig: () => null,
      getHouseholdDevices: () => ({ devices: { den: { mix: { defaults: { master: 50 } } } } }),
      getScreenPages: () => ({ 'den-desk': { pageOf: { device: 'den', screen: 'desk' } } }) } });
  expect(await mix.applyMixCommand({ deviceId: 'den-desk', value: { channel: 'master', level: 30 }, origin: 'remote' })).toMatchObject({ ok: true });
  expect((await mix.getDeviceMix({ deviceId: 'den' })).view.channels.master.level).toBe(30);
  expect(told).toEqual([['device-mix:den', 30], ['device-mix:den-desk', 30]]);
  expect((await mix.getDeviceMix({ deviceId: 'gone' })).code).toBe('DEVICE_NOT_FOUND');
});
