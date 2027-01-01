// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { JobState } from '#domains/scheduling/entities/JobState.mjs';
import { SchedulerOrchestrator } from '#apps/scheduling/SchedulerOrchestrator.mjs';
import { Scheduler } from '#system/scheduling/Scheduler.mjs';
import { YamlStateDatastore } from './YamlStateDatastore.mjs';

let root, file, backup, dataService, store, logger;
const read = target => yaml.load(fs.readFileSync(target, 'utf8'));
const put = (target, value) => fs.writeFileSync(target, typeof value === 'string' ? value : yaml.dump(value));
const old = {
  alpha: { last_run: '2026-01-02 11:00:00', nextRun: '2026-01-03 11:00:00', status: 'success', duration_ms: 42,
    error: null, extra: { revision: 1 } },
  beta: { status: 'failed', reason: 'sample' },
};
const next = new JobState({ jobId: 'alpha', status: 'success', durationMs: 11, nextRun: '2026-01-04 11:00:00' });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduler-state-'));
  dataService = new DataService({ configService: { getDataDir: () => root } });
  file = dataService.system.resolvePath('scheduling/cron-runtime');
  backup = dataService.system.resolvePath('scheduling/cron-runtime_bak');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  logger = { error: vi.fn(), info: vi.fn(), debug: vi.fn(), warn: vi.fn() };
  store = new YamlStateDatastore({ dataService, logger });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

it('keeps legacy job rows and extensions through single saves, bulk updates and backups', async () => {
  expect(await store.loadStates()).toEqual(new Map());
  await store.saveState('alpha', next);
  expect(read(file).alpha.nextRun).toBe(next.nextRun);
  put(file, old);
  fs.chmodSync(file, 0o600);
  expect(await store.getState('alpha')).toMatchObject({ lastRun: old.alpha.last_run, durationMs: 42 });
  await store.saveState('alpha', next);
  expect(read(file)).toMatchObject({ alpha: { extra: old.alpha.extra, duration_ms: 11 }, beta: old.beta });
  await store.saveAllStates(new Map([['alpha', new JobState({ jobId: 'alpha', nextRun: 'not-a-date' })]]));
  expect(read(file)).toMatchObject({ alpha: { extra: old.alpha.extra, nextRun: 'not-a-date' }, beta: old.beta });
  expect((await store.getState('alpha')).needsToRun(new Date('2026-01-02T00:00:00Z'))).toBe(true);
  put(backup, old);
  fs.chmodSync(backup, 0o600);
  await store.backup();
  expect(read(backup)).toEqual(read(file));
  for (const target of [file, backup]) expect(fs.statSync(target).mode & 0o777).toBe(0o600);
});

it('restores a verified backup only when the primary is absent and retries a failed restore', async () => {
  put(backup, old);
  fs.chmodSync(backup, 0o600);
  const saved = fs.readFileSync(backup);
  const interrupted = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('stopped'); });
  try { await expect(store.loadStates()).rejects.toThrow(); }
  finally { interrupted.mockRestore(); }
  expect(fs.existsSync(file)).toBe(false);
  expect(logger.info).not.toHaveBeenCalledWith('scheduler.stateStore.restored_from_backup');
  expect(await store.getState('alpha')).toMatchObject({ nextRun: old.alpha.nextRun });
  expect(fs.readFileSync(backup)).toEqual(saved);
  expect(read(file)).toEqual(old);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(logger.info).toHaveBeenCalledWith('scheduler.stateStore.restored_from_backup');
  await store.saveState('alpha', next);
  expect(read(file).beta).toEqual(old.beta);
  expect(fs.readFileSync(backup)).toEqual(saved);
  fs.unlinkSync(backup);
  await store.backup();
  expect(fs.statSync(backup).mode & 0o777).toBe(0o600);
});

it('refuses to replace unreadable runtime state from a stale backup or a new job', async () => {
  put(backup, old);
  const saved = fs.readFileSync(backup);
  for (const bytes of ['', 'null', '0', 'false', '[]', 'private: [broken', 'alpha: null', 'alpha: []', 'alpha: 3',
    'alpha: {nextRun: []}', 'alpha: {status: {detail: 1}}', 'jobs: {alpha: {status: failed}}']) {
    put(file, bytes);
    await expect(store.loadStates()).rejects.toThrow(/scheduler/i);
    await expect(store.saveState('alpha', next)).rejects.toThrow();
    await expect(store.saveAllStates(new Map([['alpha', next]]))).rejects.toThrow();
    await expect(store.backup()).rejects.toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
    expect(fs.readFileSync(backup)).toEqual(saved);
  }
  put(file, { newer: { status: 'pending' } });
  expect(await store.getState('newer')).toMatchObject({ status: 'pending' });
  const readFileSync = fs.readFileSync;
  const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((target, ...args) => {
    if (target === file) throw Object.assign(new Error('private'), { code: 'EIO' });
    return readFileSync(target, ...args);
  });
  try { await expect(store.saveState('alpha', next)).rejects.toThrow(); }
  finally { denied.mockRestore(); }
  expect(read(file)).toEqual({ newer: { status: 'pending' } });
  expect(fs.readFileSync(backup)).toEqual(saved);
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private');
});

it('leaves damaged backups intact while valid primary state remains usable', async () => {
  put(file, old);
  put(backup, 'private: [');
  await store.saveState('alpha', next);
  await expect(store.backup()).rejects.toThrow();
  expect(fs.readFileSync(backup, 'utf8')).toBe('private: [');
  expect(await store.getState('alpha')).toMatchObject({ nextRun: next.nextRun });
  fs.unlinkSync(file);
  await expect(store.loadStates()).rejects.toThrow();
  put(backup, 'jobs: {alpha: {status: failed}}');
  await expect(store.loadStates()).rejects.toThrow();
  expect(fs.existsSync(file)).toBe(false);
});

it('does not shadow alternate files or dangling links at either runtime path', async () => {
  for (const target of [file, backup]) {
    const alternate = target.replace(/\.yml$/, '.yaml');
    put(alternate, old);
    await expect(store.saveState('alpha', next)).rejects.toThrow();
    expect(read(alternate)).toEqual(old);
    expect(fs.existsSync(target)).toBe(false);
    fs.unlinkSync(alternate);
    fs.symlinkSync('missing', target);
    await expect(store.saveState('alpha', next)).rejects.toThrow();
    expect(fs.readlinkSync(target)).toBe('missing');
    fs.unlinkSync(target);
  }
});

it('keeps both copies after a failed write and takes the next retry', async () => {
  put(file, old);
  put(backup, old);
  for (const save of [() => store.saveState('alpha', next), () => store.backup()]) {
    const interrupted = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('stopped'); });
    try { await expect(save()).rejects.toThrow(); }
    finally { interrupted.mockRestore(); }
    expect(read(file)).toEqual(old);
    expect(read(backup)).toEqual(old);
  }
  await store.saveState('alpha', next);
  await store.backup();
  expect(read(backup).alpha.nextRun).toBe(next.nextRun);
});

it('records a directory flush warning after publishing the completed job', async () => {
  put(file, old);
  const fsync = fs.fsyncSync;
  const interrupted = vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
    if (fs.fstatSync(fd).isDirectory()) throw new Error('flush failed');
    return fsync(fd);
  });
  try { await store.saveState('alpha', next); }
  finally { interrupted.mockRestore(); }
  expect(logger.warn).toHaveBeenCalledWith('scheduler.stateStore.saved_unflushed', expect.any(Object));
  expect(read(file).alpha.nextRun).toBe(next.nextRun);
});

it('isolates startup failure to the scheduler and starts after a verified repair', async () => {
  put(file, 'private: [');
  put(backup, old);
  const clock = { now: () => new Date('2026-01-01T00:00:00Z'), every: vi.fn(() => vi.fn()) };
  const orchestrator = new SchedulerOrchestrator({
    stateStore: store, jobStore: { loadJobs: async () => [{ id: 'alpha' }] }, scheduler: { withDeadline() {} },
    timestampCodec: { format: date => date.toISOString() }, newExecutionId: () => 'execution',
  });
  const scheduler = new Scheduler({ schedulerOrchestrator: orchestrator, clock, logger });
  vi.spyOn(Scheduler, 'shouldEnable').mockReturnValue(true);
  expect(() => scheduler.start()).not.toThrow();
  await new Promise(resolve => setImmediate(resolve));
  expect(logger.error).toHaveBeenCalledWith('scheduler.init_failed', expect.any(Object));
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private');
  expect(clock.every).not.toHaveBeenCalled();
  expect(fs.readFileSync(file, 'utf8')).toBe('private: [');
  put(file, old);
  scheduler.start();
  await new Promise(resolve => setImmediate(resolve));
  expect(scheduler.getStatus().active).toBe(true);
  scheduler.stop();
});
