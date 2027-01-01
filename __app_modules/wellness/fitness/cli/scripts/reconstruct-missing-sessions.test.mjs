import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reconstructMissingSessions } from './reconstruct-missing-sessions.mjs';

const day = '2026-02-18';
let root, options, target;
function activity(name, id, time = '08:30:00') {
  const data = { id, start_date_local: day + 'T' + time + 'Z', elapsed_time: 120 };
  fs.writeFileSync(path.join(options.stravaDir, name + '.yml'), yaml.dump({ date: day, type: 'Workout', data }));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-recovery-'));
  options = { stravaDir: path.join(root, 'strava'), mediaPath: path.join(root, 'media.yml'),
    sessionsDir: path.join(root, 'sessions'), log: vi.fn() };
  target = path.join(options.sessionsDir, day, '20260218083000.yml');
  fs.mkdirSync(options.stravaDir);
  fs.writeFileSync(options.mediaPath, '{}');
  activity('first', 1);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

it('keeps earlier session days untouched and reconstructs each distinct start once', async () => {
  activity('copy', 1);
  activity('evening', 2, '18:10:00');
  expect(await reconstructMissingSessions({ ...options, dryRun: true })).toBe(2);
  expect(fs.existsSync(options.sessionsDir)).toBe(false);
  expect(await reconstructMissingSessions(options)).toBe(2);
  expect(fs.readdirSync(path.dirname(target)).sort()).toEqual(['20260218083000.yml', '20260218181000.yml']);
  const session = yaml.load(fs.readFileSync(target, 'utf8'));
  expect(session).toMatchObject({ version: 3, sessionId: '20260218083000', session: { date: day },
    participants: { user_1: { strava: { activityId: 1 } } }, summary: { reconstructed: true } });
  const previous = 'version: 2\nextra: older\n';
  fs.writeFileSync(target, previous);
  expect(await reconstructMissingSessions(options)).toBe(0);
  expect(fs.readFileSync(target, 'utf8')).toBe(previous);
});

it('stops on a failed session listing before touching an existing day', async () => {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'existing: true');
  const read = fs.readdirSync;
  vi.spyOn(fs, 'readdirSync').mockImplementation((dir, ...args) => {
    if (dir === options.sessionsDir) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return read(dir, ...args);
  });
  await expect(reconstructMissingSessions(options)).rejects.toMatchObject({ code: 'EACCES' });
  expect(fs.readFileSync(target, 'utf8')).toBe('existing: true');
});

it('refuses conflicting activities for one second before writing the batch', async () => {
  activity('earlier', 3, '07:00:00');
  activity('second', 2);
  for (const dryRun of [true, false]) {
    await expect(reconstructMissingSessions({ ...options, dryRun })).rejects.toThrow(/conflict.*20260218083000/i);
    expect(fs.existsSync(options.sessionsDir)).toBe(false);
  }
});

it('cannot replace a session published after the directory was checked', async () => {
  const link = fs.promises.link;
  vi.spyOn(fs.promises, 'link').mockImplementation(async (source, destination) => {
    if (destination === target) fs.writeFileSync(target, 'earlier: true');
    return link(source, destination);
  });
  await expect(reconstructMissingSessions(options)).rejects.toMatchObject({ code: 'EEXIST' });
  expect(fs.readFileSync(target, 'utf8')).toBe('earlier: true');
  expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)]);
});

it('leaves a failed first publication eligible for a retry', async () => {
  vi.spyOn(fs.promises, 'link').mockRejectedValueOnce(Object.assign(new Error('cannot publish'), { code: 'EIO' }));
  await expect(reconstructMissingSessions(options)).rejects.toMatchObject({ code: 'EIO' });
  expect(fs.existsSync(path.dirname(target))).toBe(false);
  expect(await reconstructMissingSessions(options)).toBe(1);
  expect(fs.existsSync(target)).toBe(true);
});

it('still runs through the stable CLI entry and leaves dry runs read-only', () => {
  const command = ['tools/cli/scripts/reconstruct-missing-sessions.mjs', options.stravaDir, options.mediaPath, options.sessionsDir];
  const dry = spawnSync(process.execPath, [...command, '--dry-run'], { encoding: 'utf8' });
  expect(dry.status, dry.stderr).toBe(0);
  expect(dry.stdout).toContain('DRY RUN');
  expect(fs.existsSync(options.sessionsDir)).toBe(false);
  const run = spawnSync(process.execPath, command, { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(fs.existsSync(target)).toBe(true);
});
