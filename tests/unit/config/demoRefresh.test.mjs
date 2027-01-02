import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { spawnSync as spawn } from 'node:child_process';
import { createRecordingGrantFile, provisionRecordingGrantFile } from '../../../__app_modules/wellness/recording/server/adapters/RecordingGrantFile.mjs';
import { DEMO_ID_FILE } from '../../../__backend/src/0_system/config/demoHousehold.mjs';
import * as retake from '../../../tools/config/demo/retakeFolder.mjs';
import { DEMO_MOMENT_FILE } from '../../../__backend/src/0_system/utils/demoStart.mjs';
import { main } from '../../../tools/config/demo-moments.mjs';
import { holdLock, openDemo, REFRESH_LOCK } from '../../../tools/config/demo/retakeFolder.mjs';
import { renderDemoHousehold } from '../../_lib/demoHousehold.mjs';

vi.mock('node:child_process', { spy: true });
vi.mock('../../../__app_modules/wellness/recording/server/adapters/RecordingGrantFile.mjs', { spy: true });

const clock = ['--now', '2026-12-29T21:20:00-08:00', '--seed', 'repeat'];
let home, demo, root, ledger, lock, spawnedInsideLock;
const invoke = (options = clock) => main(['refresh', '--data-dir', home.dataDir, '--media-dir', home.mediaDir, '--server-running', ...options], vi.fn());

beforeAll(() => {
  home = renderDemoHousehold({ timeZone: 'America/Los_Angeles' });
  demo = openDemo(home.dataDir);
  root = path.join(fs.realpathSync(home.work), 'recording');
  fs.writeFileSync(path.join(home.dataDir, 'system/config/system-local.demo.yml'), JSON.stringify({ recording: { root } }));
  ledger = path.join(root, 'reservations.json');
}, 120000);
afterAll(() => home.dispose());

beforeEach(async () => {
  fs.mkdirSync(root, { mode: 0o700 });
  const actual = await vi.importActual('../../../__app_modules/wellness/recording/server/adapters/RecordingGrantFile.mjs');
  let inside = false;
  createRecordingGrantFile.mockImplementation(folder => {
    const grants = actual.createRecordingGrantFile(folder);
    return { ...grants, exclusive: change => grants.exclusive(async transaction => {
      inside = true;
      try { return await change(transaction); } finally { inside = false; }
    }) };
  });
  spawnedInsideLock = false;
  spawn.mockClear().mockImplementation(() => {
    spawnedInsideLock = inside;
    return { status: 0 };
  });
});

afterEach(async () => {
  await lock?.release();
  lock = null;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  fs.rmSync(path.join(home.dataDir, DEMO_ID_FILE), { force: true });
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(demo.note, { force: true });
  fs.rmSync(path.join(home.dataDir, DEMO_MOMENT_FILE), { force: true });
});

it('forwards one clock inside the recording lock', async () => {
  provisionRecordingGrantFile(root);
  await invoke();
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn.mock.calls[0][1].slice(-5)).toEqual(['--server-running', ...clock]);
  expect(spawnedInsideLock).toBe(true);
});

it.each(['recording', 'unreadable', 'pending swap', 'refresh lock held', 'new-household'])('skips %s', async state => {
  provisionRecordingGrantFile(root);
  if (state === 'recording') fs.writeFileSync(ledger, JSON.stringify({ version: 1, grants: [{
    takeId: 'take', instanceId: 'demo', generation: 'generation', participantId: 'popeye',
    roomId: 'room', programId: 'program', screenId: 'screen', controllerId: 'controller',
    sourceIds: ['strap'], receiverIds: ['receiver'], routes: [{ sourceId: 'strap', receiverIds: ['receiver'] }],
    state: 'recording', expiresAt: 1000,
  }] }));
  if (state === 'unreadable') fs.writeFileSync(ledger, '{');
  if (state === 'pending swap') fs.writeFileSync(demo.note, JSON.stringify({ step: 'ready', at: Date.now() }));
  if (state === 'refresh lock held') {
    lock = await holdLock(path.join(demo.room, REFRESH_LOCK));
    expect(lock).toBeTruthy();
  }
  if (state === 'new-household') {
    const file = path.join(home.dataDir, DEMO_MOMENT_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ start: state }));
  }
  await invoke();
  expect(spawn).not.toHaveBeenCalled();
});

it('refuses the first tick until provisioning and never bypasses a missing ledger during a grant', async () => {
  await invoke([]);
  expect(spawn).not.toHaveBeenCalled();
  provisionRecordingGrantFile(root);
  await createRecordingGrantFile(root).exclusive(async () => {
    fs.unlinkSync(ledger);
    await invoke([]);
    expect(spawn).not.toHaveBeenCalled();
  });
});

it('reports a failed child and releases both locks for the next tick', async () => {
  provisionRecordingGrantFile(root);
  const previous = process.exitCode;
  try {
    spawn.mockReturnValueOnce({ status: 1 });
    await invoke([]);
    expect(process.exitCode).toBe(1);
    await invoke([]);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn.mock.calls[1][1].at(-1)).toBe('--server-running');
    expect(spawnedInsideLock).toBe(true);
  } finally { process.exitCode = previous; }
});

it('skips an unsupported recording ledger version even when its grant list is empty', async () => {
  provisionRecordingGrantFile(root);
  fs.writeFileSync(ledger, JSON.stringify({ version: 2, grants: [] }));
  await invoke();
  expect(spawn).not.toHaveBeenCalled();
});

it('propagates a generator launch error and allows the next tick', async () => {
  provisionRecordingGrantFile(root);
  const failure = new Error('Cannot launch generator');
  spawn.mockImplementationOnce(() => { throw failure; });
  await expect(invoke()).rejects.toBe(failure);
  await invoke();
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(spawnedInsideLock).toBe(true);
});

const generation = 'a'.repeat(32);
const replacement = 'b'.repeat(32);

function pinGeneration(actual, expected = generation) {
  vi.stubEnv('DEMO_EXPECTED_HOUSEHOLD_ID', expected);
  const file = path.join(home.dataDir, DEMO_ID_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (actual === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, actual);
  return file;
}

it.each([
  ['missing ID', null, generation],
  ['blank ID', ' ', generation],
  ['different ID', replacement, generation],
  ['empty pin', generation, ''],
  ['blank pin', generation, ' '],
])('refuses a pinned refresh for %s', async (_, actual, expected) => {
  provisionRecordingGrantFile(root);
  pinGeneration(actual, expected);
  await expect(invoke()).rejects.toThrow(/household generation/i);
  expect(spawn).not.toHaveBeenCalled();
});

it('checks the generation after acquiring the refresh lock and retries once restored', async () => {
  provisionRecordingGrantFile(root);
  const file = pinGeneration(generation);
  const acquire = retake.holdLock;
  vi.spyOn(retake, 'holdLock').mockImplementationOnce(pathname => {
    fs.writeFileSync(file, replacement);
    return acquire(pathname);
  });
  await expect(invoke()).rejects.toThrow(/household generation/i);
  expect(spawn).not.toHaveBeenCalled();
  fs.writeFileSync(file, generation);
  await invoke();
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawnedInsideLock).toBe(true);
});

it('exits unsuccessfully on a generation mismatch before checking recording grants', async () => {
  pinGeneration(replacement);
  const { spawnSync } = await vi.importActual('node:child_process');
  const result = spawnSync(process.execPath, [
    'tools/config/demo-moments.mjs', 'refresh', '--data-dir', home.dataDir,
    '--media-dir', home.mediaDir, '--server-running',
  ], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/household generation/i);
});
