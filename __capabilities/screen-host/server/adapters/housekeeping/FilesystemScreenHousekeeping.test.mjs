import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { FilesystemScreenHousekeeping } from './FilesystemScreenHousekeeping.mjs';
import { screenHousekeepingSteps } from './steps/index.mjs';
import { FilesystemScreensRepository } from '../persistence/FilesystemScreensRepository.mjs';

const NESTED = 'screen: room-a\nroutes:\n  menu-a/game:\n    app: app-x\n    appPath: game:menu-a\n';
const PLAIN = 'screen: room-b\n';
const logs = [];
const logger = { info: (event, data) => logs.push({ level: 'info', event, data }), warn: (event, data) => logs.push({ level: 'warn', event, data }), error: (event, data) => logs.push({ level: 'error', event, data }) };
let household;
const screens = (...parts) => path.join(household, 'screens', ...parts);
const runner = (steps = screenHousekeepingSteps) => new FilesystemScreenHousekeeping({ householdDir: household, steps, clock: () => new Date('2026-12-16T00:00:00Z'), logger });

beforeEach(() => {
  household = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-hk-'));
  fs.mkdirSync(screens(), { recursive: true });
  fs.writeFileSync(screens('room-a.yml'), NESTED);
  fs.writeFileSync(screens('room-b.yml'), PLAIN);
  fs.mkdirSync(screens('_backups'));
  fs.writeFileSync(screens('_backups', 'room-a.yml.bak'), NESTED);
  fs.writeFileSync(screens('notes.txt'), 'routes:\n  x/y:\n    app: z\n');
  logs.length = 0;
});
afterEach(() => fs.rmSync(household, { recursive: true, force: true }));

describe('screen housekeeping', () => {
  it('archives, then rewrites only the screen configs that need it, and records the step', async () => {
    const { ran } = await runner().runPending();
    expect(ran).toEqual([{ id: '2026-12-16-declare-durable-routes', outcome: 'done', refused: [], rewritten: [{ file: 'room-a.yml', archive: 'room-a.yml', declared: ['menu-a'] }] }]);
    expect(fs.readFileSync(screens('room-a.yml'), 'utf8')).toBe(`${NESTED}  menu-a:\n    persistPath: true\n`);
    expect(fs.readFileSync(screens('_housekeeping', '2026-12-16-declare-durable-routes', 'room-a.yml'), 'utf8')).toBe(NESTED);
    expect(fs.readFileSync(screens('room-b.yml'), 'utf8')).toBe(PLAIN);
    expect(fs.readFileSync(screens('_backups', 'room-a.yml.bak'), 'utf8')).toBe(NESTED);
    expect(fs.readFileSync(screens('notes.txt'), 'utf8')).toContain('x/y');
    expect(yaml.load(fs.readFileSync(screens('_housekeeping', 'ledger.yml'), 'utf8'))).toEqual({
      schema: 'screen-housekeeping/v1',
      steps: { '2026-12-16-declare-durable-routes': { at: '2026-12-16T00:00:00.000Z', outcome: 'done', files: ['room-a.yml'] } },
    });
    expect(logs).toEqual([expect.objectContaining({ level: 'info', event: 'screens.housekeeping.step' })]);
  });

  it('never runs a recorded step again', async () => {
    await runner().runPending();
    fs.writeFileSync(screens('room-a.yml'), NESTED);
    expect((await runner().runPending()).ran).toEqual([]);
    expect(fs.readFileSync(screens('room-a.yml'), 'utf8')).toBe(NESTED);
  });

  it('keeps an earlier archive and archives a changed live file beside it', async () => {
    fs.mkdirSync(screens('_housekeeping', '2026-12-16-declare-durable-routes'), { recursive: true });
    fs.writeFileSync(screens('_housekeeping', '2026-12-16-declare-durable-routes', 'room-a.yml'), 'older\n');
    const { ran } = await runner().runPending();
    expect(ran[0].rewritten[0].archive).toBe('room-a.yml.1');
    expect(fs.readFileSync(screens('_housekeeping', '2026-12-16-declare-durable-routes', 'room-a.yml'), 'utf8')).toBe('older\n');
    expect(fs.readFileSync(screens('_housekeeping', '2026-12-16-declare-durable-routes', 'room-a.yml.1'), 'utf8')).toBe(NESTED);
  });

  it('leaves a file it cannot edit safely, warns, and retries next pass', async () => {
    fs.writeFileSync(screens('room-a.yml'), 'routes: {menu-a/game: {app: app-x}}\n');
    const { ran } = await runner().runPending();
    expect(ran[0]).toMatchObject({ outcome: 'refused', refused: [{ file: 'room-a.yml', reason: 'routes-not-a-block-map' }] });
    expect(fs.existsSync(screens('_housekeeping', 'ledger.yml'))).toBe(false);
    expect(logs[0]).toMatchObject({ level: 'warn' });
  });

  it('is not listed as a screen by the screens repository', async () => {
    await runner().runPending();
    const { entries } = await new FilesystemScreensRepository({ householdDir: household, logger }).listScreenDocuments();
    expect(entries.map((entry) => entry.id).sort()).toEqual(['room-a', 'room-b']);
  });

  it('does nothing without a screens folder', async () => {
    fs.rmSync(screens(), { recursive: true });
    expect(await runner().runPending()).toEqual({ ran: [{ id: '2026-12-16-declare-durable-routes', outcome: 'noop', rewritten: [], refused: [] }] });
  });
});
