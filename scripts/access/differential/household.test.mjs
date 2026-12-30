import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNoOpHomeAutomationGateway } from '#adapters/integrations/noops.mjs';
import { Device } from '#apps/devices/services/Device.mjs';
import { YamlHomeDashboardConfigRepository } from '../../../__app_modules/household/home/server/adapters/persistence/YamlHomeDashboardConfigRepository.mjs';
import { ToggleDashboardEntity } from '../../../__app_modules/household/home/server/application/home-automation/usecases/ToggleDashboardEntity.mjs';
import { CALL_SETUP_TTL_MS } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs';
import { createCallLease } from '../../../__capabilities/calling/server/composition.mjs';
import { homelineCallKinds } from "../../../__app_modules/household/homeline/server/composition.mjs";
import { NewsReporterConfigProjection } from '../../../__app_modules/media/newsreporter/server/adapters/NewsReporterConfigProjection.mjs';
import { NewsReporterService } from '../../../__app_modules/media/newsreporter/server/application/NewsReporterService.mjs';
import { isEditionReporter } from '../../../__app_modules/media/newsreporter/server/application/edition/editionConfig.mjs';
import { requests as asks } from './asks.mjs';
import { CALLERS } from './callers.mjs';
import { houseFiles } from './houseFiles.mjs';
import { prepare, requests } from './household.mjs';
import { readOwnSet } from './ownSet.mjs';
import { requests as main } from './requests.mjs';
import { requests as targets } from './targets.mjs';
import { requests as writes } from './writes.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const of = group => requests.filter(row => row.id.startsWith(group + '.'));
let data; let files;
beforeEach(() => {
  data = join(mkdtempSync(join(tmpdir(), 'dayside-household-')), 'data');
  files = houseFiles(data);
  files.write('newsreporter/config', { sample: { schedule: '0 3 1 1 *' } });
  files.write('hardware/devices', { devices: { den: { type: 'screen' } } });
  prepare({ data });
});
afterEach(() => rmSync(join(data, '..'), { recursive: true, force: true }));

it('is a set of six apart from the others, and keeps what the installation had', () => {
  expect(readOwnSet({ requests, prepare }, CALLERS).requests).toHaveLength(6);
  const others = new Set([...main, ...targets, ...writes, ...asks].map(row => row.id));
  expect(requests.filter(row => others.has(row.id))).toEqual([]);
  expect(files.read('newsreporter/config').sample).toEqual({ schedule: '0 3 1 1 *' });
  expect(files.read('hardware/devices').devices.den).toEqual({ type: 'screen' });
  expect(() => prepare({ data })).toThrow('already has household/home/dashboard.yml');
});

it('runs each paper without a source, a model or a printer', async () => {
  const unused = vi.fn(() => { throw new Error('not expected'); });
  const service = new NewsReporterService({
    configProjection: new NewsReporterConfigProjection({ configService: { getHouseholdAppConfig: () => files.read('newsreporter/config'), getHouseholdTimezone: () => 'UTC' } }),
    sourceRegistry: { create: unused }, consolidator: { consolidate: unused }, sinkRegistry: { create: unused }, history: { record: vi.fn() }, logger,
  });
  for (const row of of('newsreporter')) {
    const id = row.path.split('/')[2];
    // An edition would be composed, with a model, instead of run.
    expect(isEditionReporter(files.read('newsreporter/config')[id])).toBe(false);
    expect(await service.run(id, row.body)).toMatchObject({ status: 'empty' });
  }
  expect(unused).not.toHaveBeenCalled();
});

it('allows each light without looking it up, and says that nothing was switched', async () => {
  const haGateway = createNoOpHomeAutomationGateway();
  const lookUp = vi.spyOn(haGateway, 'getState');
  const toggle = new ToggleDashboardEntity({ haGateway, logger,
    configRepository: new YamlHomeDashboardConfigRepository({ dataService: { household: { read: path => files.read(path) } }, logger }) });
  for (const { body } of of('home-toggle')) expect(await toggle.execute(body)).toMatchObject({ ok: false });
  expect(lookUp).not.toHaveBeenCalled();
});

/** Time that stands still until it is moved. What was asked for later then runs, in order. */
function fakeTime() {
  let now = 0; let waiting = [];
  return {
    clock: { now: () => now },
    scheduler: {
      after(ms, run) { const entry = { at: now + ms, run }; waiting.push(entry); return () => { waiting = waiting.filter(other => other !== entry); }; },
      wait: async () => { throw new Error('not expected'); },
    },
    waiting: () => waiting.length,
    pass(ms) {
      now += ms;
      const due = waiting.filter(entry => entry.at <= now).sort((one, other) => one.at - other.at);
      waiting = waiting.filter(entry => entry.at > now);
      for (const entry of due) entry.run();
      return due.length;
    },
  };
}

it('reserves each screen in both runs, lets both calls expire, and commands no screen', async () => {
  const wake = vi.fn(); const commands = []; const devices = new Map();
  const volume = { volumeState: vi.fn(), volume: vi.fn() };
  const looksOnly = ['constructor', 'getState', 'getCapabilities'];
  const deviceService = { get(id) {
    const saved = files.read('hardware/devices').devices[id];
    if (!saved) return null;
    if (!devices.has(id)) {
      const device = new Device({ id, ...saved }, {}, { logger });
      // Everything else a device can be told: power, load, screen, volume and whatever is added later.
      for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(Device.prototype))) {
        if (typeof value === 'function' && !looksOnly.includes(name)) device[name] = () => { commands.push(name); return { ok: true }; };
      }
      for (const name of ['powerOn', 'powerOff', 'loadContent', 'setScreen', 'setVolume']) expect(Object.hasOwn(device, name)).toBe(true);
      devices.set(id, device);
    }
    return devices.get(id);
  } };
  for (let start = 0; start < 2; start += 1) {
    const time = fakeTime();
    const restored = [];
    const lease = createCallLease({ kinds: homelineCallKinds, deviceService, wakeAndLoadService: { execute: wake }, volumeService: volume, clock: time.clock, scheduler: time.scheduler,
      logger: { ...logger, info: (name, fields) => { if (name === 'homeline.device.restored') restored.push(fields); } } });
    for (const { body } of of('homeline')) expect(await lease.reserve({ ...body, callerId: 'sample' })).toMatchObject({ kind: 'ok' });
    // Within one run a screen is taken: that is why each caller has one.
    expect(await lease.reserve({ ...of('homeline')[0].body, callerId: 'sample' })).toMatchObject({ kind: 'busy' });
    expect(time.waiting()).toBe(2);
    expect(time.pass(CALL_SETUP_TTL_MS - 1)).toBe(0);
    expect(time.pass(1)).toBe(2);
    await vi.waitFor(() => expect(restored).toHaveLength(2));
    expect(restored.map(row => row.deviceId).sort()).toEqual(of('homeline').map(row => row.body.deviceId).sort());
    for (const row of restored) expect(row).toMatchObject({ outcome: 'left_on', reason: 'no_restorable_content' });
    expect(time.waiting()).toBe(0);
  }
  expect(commands).toEqual([]);
  expect(wake).not.toHaveBeenCalled();
  expect(volume.volumeState).not.toHaveBeenCalled();
  expect(volume.volume).not.toHaveBeenCalled();
});
