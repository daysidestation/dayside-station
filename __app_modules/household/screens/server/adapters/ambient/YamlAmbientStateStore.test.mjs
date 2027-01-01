import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import yaml from 'js-yaml';
import { AmbientSchedulerService } from '../../application/ambient/AmbientSchedulerService.mjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YamlAmbientStateStore } from "./YamlAmbientStateStore.mjs";

let dataDir;
afterEach(() => fs.rm(dataDir, { recursive: true, force: true }));

beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ambient-state-store-'));
});

describe('YamlAmbientStateStore', () => {
  it('returns the empty runtime state when no persisted state exists', async () => {
    const store = new YamlAmbientStateStore({ dataDir });

    await expect(store.load()).resolves.toEqual({ owned: null, handled: {} });
  });

  it('persists only the runtime state shape it owns', async () => {
    const store = new YamlAmbientStateStore({ dataDir });

    await store.save({ owned: 'quiet-hours', handled: { display: '2026-08-28T12:00:00Z' }, ignored: true });

    await expect(store.load()).resolves.toEqual({
      owned: 'quiet-hours', handled: { display: '2026-08-28T12:00:00Z' },
    });
  });

  it('warns and degrades to an empty state for malformed YAML', async () => {
    const logger = { warn: vi.fn() };
    const store = new YamlAmbientStateStore({ dataDir, logger });
    const file = path.join(dataDir, 'system/state/ambient-runtime.yml');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'owned: { broken', 'utf8');

    await expect(store.load()).resolves.toEqual({ owned: null, handled: {} });
    expect(logger.warn).toHaveBeenCalledWith('ambient.state.read_failed', expect.any(Object));
  });
});

const runtime = () => path.join(dataDir, 'system/state/ambient-runtime.yml');
const monday = at => new Date('2026-12-28T' + at + ':00Z');
function watch(stateStore) {
  const wake = vi.fn(async () => ({ ok: true }));
  const powerOff = vi.fn();
  const job = new AmbientSchedulerService({
    scheduler: { every: vi.fn() }, timeZone: 'UTC', stateStore, logger: {},
    loadSchedule: async () => ({ warnings: [], windows: [
      { key: 'am', days: [1], startMin: 420, endMin: 540, preset: 'p', device: 'hall' },
    ] }),
    tracker: { isPlaying: () => false, current: () => ({ scene: { kind: 'art', ref: 'art:p' } }) },
    wakeAndLoadService: { execute: wake }, deviceService: { get: () => ({ powerOff }) },
  });
  return { tick: at => job.runOnce(monday(at)), wake, powerOff };
}

it('retains annotations and legacy device ownership while rolling handled dates forward', async () => {
  const store = new YamlAmbientStateStore({ dataDir });
  const file = runtime();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, yaml.dump({ note: 'retain', owned: { key: 'am', preset: 'p', device: 'hall', extra: 3 },
    handled: { '2026-12-27': {}, '2026-12-28': { am: { startHandled: true, extra: 5 } } } }), { mode: 0o600 });
  expect((await store.loadForTick()).owned.device).toBe('hall');
  const { tick, wake, powerOff } = watch(store);
  await tick('07:30');
  const next = yaml.load(await fs.readFile(file, 'utf8'));
  expect(next.note).toBe('retain');
  expect(next.owned.hall.extra).toBe(3);
  expect(next.handled).toEqual({ '2026-12-28': { am: { startHandled: true, extra: 5 } } });
  expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  await tick('09:01');
  expect(wake).not.toHaveBeenCalled();
  expect(powerOff).toHaveBeenCalledOnce();
});

it('stops a damaged schedule tick before device actions and resumes after repair', async () => {
  const store = new YamlAmbientStateStore({ dataDir, logger: {} });
  const { tick, wake } = watch(store);
  await tick('06:59');
  const file = runtime();
  const saved = await fs.readFile(file);
  for (const damaged of ['[bad', 'null', '[]', 'owned: {hall: 4}', 'handled: {day: false}', 'handled: {day: {am: {startHandled: 3}}}']) {
    await fs.writeFile(file, damaged);
    await expect(tick('07:00')).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe(damaged);
    expect(wake).not.toHaveBeenCalled();
  }
  await fs.writeFile(file, saved);
  await tick('07:01');
  expect(wake).toHaveBeenCalledOnce();
  expect((await store.loadForTick()).handled['2026-12-28'].am.startHandled).toBe(true);
});

it('retries an interrupted state save without repeating a completed load', async () => {
  const store = new YamlAmbientStateStore({ dataDir });
  const { tick, wake } = watch(store);
  await tick('06:59');
  vi.spyOn(store, 'save').mockRejectedValueOnce(new Error('write failed'));
  await expect(tick('07:00')).rejects.toThrow('write failed');
  await tick('07:01');
  expect(wake).toHaveBeenCalledOnce();
  expect((await store.load()).owned.hall.key).toBe('am');
});

it('rejects contradictory start and end receipts and mismatched owner identities', async () => {
  const store = new YamlAmbientStateStore({ dataDir, logger: {} });
  const { tick, wake, powerOff } = watch(store);
  await tick('06:59');
  const day = '2026-12-28';
  for (const doc of [
    { owned: null, handled: { [day]: { am: { endHandled: true } } } },
    { owned: { hall: { key: 'am', device: 'other', preset: 'p' } }, handled: { [day]: { am: { startHandled: true } } } },
  ]) {
    await fs.writeFile(runtime(), yaml.dump(doc));
    await expect(tick('07:01')).rejects.toThrow();
    await expect(tick('09:01')).rejects.toThrow();
    expect(wake).not.toHaveBeenCalled();
    expect(powerOff).not.toHaveBeenCalled();
  }
});

it('does not restart a matching owned scene when its start receipt is missing', async () => {
  const store = new YamlAmbientStateStore({ dataDir });
  const { tick, wake, powerOff } = watch(store);
  await tick('06:59');
  await fs.writeFile(runtime(), yaml.dump({ owned: { hall: { key: 'am', preset: 'p' } }, handled: {} }));
  await tick('07:01');
  expect(wake).not.toHaveBeenCalled();
  await tick('09:01');
  expect(powerOff).toHaveBeenCalledOnce();
});
