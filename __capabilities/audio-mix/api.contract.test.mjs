import { expect, it, vi } from 'vitest';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { deviceFixture } from '../../tests/_lib/api-contract/deviceFixture.mjs';
import { createMixRouter } from './server/api/mixRouter.mjs';
import { DeviceMixAccess } from './server/application/DeviceMixAccess.mjs';
import { effectiveMixSettings } from './server/domain/MixPolicy.mjs';
import { GetDeviceMix } from './server/application/usecases/GetDeviceMix.mjs';
import { ApplyMixCommand } from './server/application/usecases/ApplyMixCommand.mjs';
import { SeedDeviceMix } from './server/application/usecases/SeedDeviceMix.mjs';
import { DeclareSurface } from './server/application/usecases/DeclareSurface.mjs';
import { SetContentTrim } from './server/application/usecases/SetContentTrim.mjs';

it('compiles shared mix bindings and applies actual mix effects only with exact signed-device grants', async () => {
  const records = new Map();
  let trims = {};
  const publisher = { changed: vi.fn(), refused: vi.fn() };
  const repository = {
    load: vi.fn(async id => records.has(id) ? structuredClone(records.get(id)) : null),
    save: vi.fn(async record => records.set(record.deviceId, structuredClone(record))),
    loadContentTrims: vi.fn(async () => ({ ...trims })),
    mergeContentTrims: vi.fn(async entries => { trims = { ...trims, ...entries }; return { added: Object.keys(entries).length }; }),
    setContentTrim: vi.fn(async (selector, db) => {
      const previous = trims[selector] ?? null;
      trims[selector] = db;
      return { ok: true, db, previous };
    }),
  };
  const settings = { forDevice: id => ({ known: id === 'screen-a', configured: true, settings: effectiveMixSettings({}) }) };
  const now = () => 1893456000000;
  const access = new DeviceMixAccess({ repository, settings, now });
  const deps = { access, publisher, logger: {}, now };
  const useCase = Type => { const instance = new Type(deps); return instance.execute.bind(instance); };
  const router = () => createMixRouter({
    getDeviceMix: useCase(GetDeviceMix), applyMixCommand: useCase(ApplyMixCommand), seedDeviceMix: useCase(SeedDeviceMix),
    declareSurface: useCase(DeclareSurface), setContentTrim: useCase(SetContentTrim),
  });
  const f = await deviceFixture({ mount: app => app.use('/api/v1/device',
    createDeviceRouter({ audioMix: { router: router() } })) });
  const mix = '/api/v1/device/screen-a/mix';
  const contractPath = '/api/v1/device/:deviceId/mix';
  expect(f.rows.filter(row => row.sourceOwner === '__capabilities/audio-mix')).toHaveLength(6);
  const read = () => f.send('GET', mix);
  await read().expect(403);
  expect(repository.save).not.toHaveBeenCalled();
  f.grant('device.control.read', 'device', 'screen-a');
  f.validate('GET', contractPath, await read().expect(200));
  expect(repository.save).toHaveBeenCalledTimes(1);
  await f.send('HEAD', mix).expect(200);
  expect(repository.save).toHaveBeenCalledTimes(1);
  const command = { channel: 'master', step: 1, commandId: 'fixture-command' };
  const change = payload => f.send('PUT', mix, payload);
  await change(command).expect(403);
  f.grant('device.control.write', 'device', 'screen-a');
  f.validate('PUT', contractPath, await change(command).expect(200), command);
  const mute = { channel: 'master', toggleMute: true };
  f.validate('PUT', contractPath, await change(mute).expect(200), mute);
  const saved = repository.save.mock.calls.length;
  await change({ ...command, origin: 'remote' }).expect(403);
  await change(command).set('X-Dayside-Device', 'fleet:other').expect(403);
  await change({ channel: 'master', level: 10, step: 1 }).expect(400);
  expect(repository.save).toHaveBeenCalledTimes(saved);
  const declaration = { app: 'fixture', channels: ['video'] };
  f.validate('PUT', contractPath + '/surface', await f.send('PUT', mix + '/surface', declaration).expect(200), declaration);
  const seed = { channels: { master: { level: 50 } }, contentTrims: { 'plex:1': -2 }, version: 1 };
  f.validate('POST', contractPath + '/import', await f.send('POST', mix + '/import', seed).expect(200), seed);
  f.validate('POST', contractPath + '/import', await f.send('POST', mix + '/import', seed).expect(200), seed);
  const trim = { selector: 'plex:1', db: -4, origin: 'local-touch' };
  const setTrim = () => f.send('PUT', mix + '/content-trim', trim);
  await setTrim().expect(403);
  expect(repository.setContentTrim).not.toHaveBeenCalled();
  f.grant('device.content-trim.write', 'content-trims', 'home');
  f.validate('PUT', contractPath + '/content-trim', await setTrim().expect(200), trim);
  expect(trims).toEqual({ 'plex:1': -4 });
  const liveGrants = f.credentialGrants.splice(0, f.credentialGrants.length);
  f.credentialGrants.push(...liveGrants.filter(g => g.action !== 'device.control.write'));
  await setTrim().expect(403);
  f.credentialGrants.splice(0, f.credentialGrants.length, ...liveGrants);
  f.grants.splice(f.grants.findIndex(g => g.action === 'device.control.write'), 1);
  await setTrim().expect(403);
  expect(repository.setContentTrim).toHaveBeenCalledTimes(1);
  expect(trims).toEqual({ 'plex:1': -4 });
});
