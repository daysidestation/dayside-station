import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';
import { YamlSchoolCalcDeviceRepository } from './YamlSchoolCalcDeviceRepository.mjs';
import { SchoolCalcDevice } from '../../../domain/schoolcalc/index.mjs';
import { EnrollSchoolCalcDevice } from '../../../application/schoolcalc/EnrollSchoolCalcDevice.mjs';
import { IdentifySchoolCalcDevice } from '../../../application/schoolcalc/IdentifySchoolCalcDevice.mjs';

const deviceId = 'SYNTH01';
const initial = {
  deviceId, platformId: 'future', label: 'Test', catalogId: 'catalog', createdAt: '2026-01-01T00:00:00.000Z',
};
const observe = (device, relayId = 'relay') => device.observe({
  capabilityReport: { deviceId, platformId: initial.platformId, installedArtifactIds: ['demo'] },
  observedAt: '2026-01-02T00:00:00.000Z', relayId,
});
const codes = {
  get: platformId => ({ platformId, encodeDeviceIdentity: () => 'example', encodeLearnerRoster: () => 'roster' }),
  decodeDeviceIdentity: () => ({ codec: { platformId: initial.platformId }, identity: initial }),
};

describe('SchoolCalc enrolled device history', () => {
  let directory, devices, file;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'calc-device-'));
    devices = new YamlSchoolCalcDeviceRepository({ directory });
    file = path.join(directory, deviceId + '.yml');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('keeps legacy enrollment, retired learner keys and delivery receipts when observing a device', async () => {
    const legacy = {
      ...initial, note: { source: 'earlier' },
      deliveryRequests: [{ requestId: 3, learnerKey: 1, action: 'remove', artifactId: 'older', recordDigest: 'receipt' }],
    };
    fs.writeFileSync(file, JSON.stringify(legacy), { mode: 0o600 });
    const original = await devices.findByCompactId(deviceId);
    expect(original.revision).toBe(0);
    const first = original.synchronizeLearners({ learners: [{ id: 'first', name: 'A' }], synchronizedAt: 'then' });
    await devices.saveDevice(first.device, { expectedRevision: 0 });
    const second = first.device.synchronizeLearners({ learners: [{ id: 'second', name: 'B' }], synchronizedAt: 'now' });
    await devices.saveDevice(observe(second.device), { expectedRevision: 1 });
    const restored = await new YamlSchoolCalcDeviceRepository({ directory }).getDevice(deviceId);
    expect(restored.resolveLearnerKey(1)).toMatchObject({ learnerId: 'first', active: false });
    expect(restored.resolveLearnerKey(2)).toMatchObject({ learnerId: 'second', active: true });
    expect(restored.deliveryRequests).toEqual(legacy.deliveryRequests);
    expect(load(fs.readFileSync(file, 'utf8')).note).toEqual(legacy.note);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('refuses to enroll over unreadable calculator history or identify a different device', async () => {
    const enroll = new EnrollSchoolCalcDevice({
      devices, deviceIdFactory: () => deviceId, codecs: codes, learners: { listLearners: () => [] },
    });
    const identify = new IdentifySchoolCalcDevice({ devices, codecs: codes });
    for (const raw of [
      'private: [', '', 'null', 'false', '[]', '{}',
      JSON.stringify({ ...initial, deviceId: 'OTHER02' }),
      JSON.stringify({ ...initial, capabilityReport: { deviceId: 'OTHER02', platformId: 'future' } }),
      JSON.stringify({ ...initial, deliveryRequests: [null] }),
      JSON.stringify({ ...initial, learnerBindings: null }),
      JSON.stringify({ ...initial, revision: null }),
      JSON.stringify({ ...initial, deliveryRequests: [{ requestId: 2, recordDigest: 'a' }, { requestId: 2, recordDigest: 'b' }] }),
      JSON.stringify({ ...initial, hasObserved: 'false' }),
    ]) {
      fs.writeFileSync(file, raw);
      await expect(enroll.execute(initial)).rejects.toThrow();
      await expect(identify.execute({ record: 'example' })).rejects.toThrow();
      await expect(devices.saveDevice(SchoolCalcDevice.enroll(initial))).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(raw);
    }
  });

  it('refuses inaccessible, dangling or alternate records without creating a shadow enrollment', async () => {
    const create = () => devices.saveDevice(SchoolCalcDevice.enroll(initial));
    fs.symlinkSync('missing.yml', file);
    await expect(create()).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
    expect(fs.readlinkSync(file)).toBe('missing.yml');
    fs.unlinkSync(file);
    const alternate = path.join(directory, deviceId + '.yaml');
    fs.writeFileSync(alternate, JSON.stringify(initial));
    await expect(create()).rejects.toThrow();
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(alternate, 'utf8')).toBe(JSON.stringify(initial));
    fs.renameSync(alternate, file);
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === file) throw Object.assign(new Error('private'), { code: 'EIO' });
      return read(name, ...args);
    });
    await expect(create()).rejects.toMatchObject({ code: 'EIO', message: expect.not.stringContaining('private') });
    expect(read(file, 'utf8')).toBe(JSON.stringify(initial));
  });

  it('restores an enrollment through both callers and rejects racing revisions from separate instances', async () => {
    const enroll = new EnrollSchoolCalcDevice({
      devices, deviceIdFactory: () => deviceId, codecs: codes,
      learners: { listLearners: () => [{ id: 'learner', name: 'Example' }] },
    });
    const saved = await enroll.execute(initial);
    const other = new YamlSchoolCalcDeviceRepository({ directory });
    const identify = new IdentifySchoolCalcDevice({ devices: other, codecs: codes });
    expect(await identify.execute({ record: saved.identityRecord })).toMatchObject({ deviceId, revision: 1 });
    const first = await devices.getDevice(deviceId);
    await expect(other.saveDevice(first)).rejects.toMatchObject({ code: 'SCHOOLCALC_DEVICE_ALREADY_EXISTS' });
    const writes = await Promise.allSettled([
      devices.saveDevice(observe(first, 'a'), { expectedRevision: 1 }),
      other.saveDevice(observe(first, 'b'), { expectedRevision: 1 }),
    ]);
    expect(writes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(writes.find(result => result.status === 'rejected')?.reason.code).toBe('SCHOOLCALC_DEVICE_REVISION_CONFLICT');
    const updated = await devices.getDevice(deviceId);
    expect(updated.revision).toBe(2);
    expect(updated.resolveLearnerKey(1).learnerId).toBe('learner');
    const conflicting = SchoolCalcDevice.restore({ ...initial, revision: 3 });
    await expect(devices.saveDevice(conflicting, { expectedRevision: 2 })).rejects.toThrow();
    expect((await devices.getDevice(deviceId)).revision).toBe(2);
  });

  it('does not return an enrollment receipt if publication fails', async () => {
    const broken = new YamlSchoolCalcDeviceRepository({ directory, io: { load: () => null, save: () => false } });
    const enroll = new EnrollSchoolCalcDevice({
      devices: broken, deviceIdFactory: () => deviceId, codecs: codes, learners: { listLearners: () => [] },
    });
    await expect(enroll.execute(initial)).rejects.toThrow();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('does not replace a readable link with a disconnected enrollment', async () => {
    const target = path.join(directory, 'original.yml');
    fs.writeFileSync(target, JSON.stringify(initial));
    fs.symlinkSync(target, file);
    const original = await devices.getDevice(deviceId);
    await expect(devices.saveDevice(observe(original), { expectedRevision: 0 })).rejects.toThrow();
    expect(fs.readlinkSync(file)).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe(JSON.stringify(initial));
  });
});
