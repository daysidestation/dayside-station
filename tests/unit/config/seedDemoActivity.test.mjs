import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOCK = path.join(ROOT, '__backend/src/0_system/utils/exclusiveFileLock.mjs');
const SCRIPT = path.join(ROOT, 'tools/config/seed-demo-activity.mjs');
const TEMPLATE = path.join(ROOT, '__docs/configuration/demo/data');
const PREFIX = 'dayside-demo-seed__';

let work;
let dataDir;
const seed = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
/** One area only: each area has its own tests, and writing them all is slow. */
const seedFinanceOnly = (...args) => seed('--areas=finance', ...args);
const calendarPath = () => path.join(dataDir, 'household/calendar/calendar.yml');
const readCalendar = () => parse(fs.readFileSync(calendarPath(), 'utf8'));

beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-demo-'));
  dataDir = path.join(work, 'data');
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, [
    'HOUSEHOLD_NAME=The Oyl House', 'TIMEZONE=America/New_York',
    'PUBLIC_HOST=dayside.example.com', 'LAN_HOST=192.0.2.20:3111', '',
  ].join('\n'));
  const rendered = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), TEMPLATE, dataDir, values], { encoding: 'utf8' });
  expect(rendered.stderr).toBe('');
});
afterEach(() => fs.rmSync(work, { recursive: true, force: true }));

describe('seed-demo-activity', { timeout: 60_000 }, () => {
  it('seeds the rendered demo with the documented command', () => {
    const run = seed('--data-dir', dataDir);
    // Node may print module-format warnings for app files the seeder loads.
    expect(run.stderr).not.toContain('seed failed');
    expect(run.status).toBe(0);
    for (const area of ['finance', 'fitness', 'health', 'piano', 'school', 'personal', 'household', 'media', 'screens', 'games']) expect(run.stdout).toMatch(new RegExp(`  ${area}: .*\\b[1-9]`));
    expect(readCalendar().length).toBeGreaterThanOrEqual(29);
  }, 180_000);

  it('fills Finance with two years the app can compile', () => {
    seedFinanceOnly('--data-dir=' + dataDir, '--today=2026-12-22');
    const finance = (file) => parse(fs.readFileSync(path.join(dataDir, 'household/finance', file), 'utf8'));
    const { budgets, mortgage } = finance('finances.yml');
    expect(Object.keys(budgets).sort()).toEqual(['2025-01-01', '2026-01-01']);
    for (const month of Object.values(budgets['2025-01-01'].monthlyBudget)) {
      expect(month.income).toBeGreaterThan(5000);
      expect(month.dayToDaySpending).toBeGreaterThan(1000);
      expect(month.monthlyCategories.Unbudgeted).toBeUndefined();
    }
    expect(mortgage.balance).toBeGreaterThan(0);
    expect(finance('2026-01-01/transactions.yml').transactions.every((row) => row.date <= '2026-12-22')).toBe(true);
  });

  it('gives identical files for the same date and seed', () => {
    const args = ['--data-dir=' + dataDir, '--today=2026-12-22'];
    seedFinanceOnly(...args);
    const first = fs.readFileSync(calendarPath(), 'utf8');
    seedFinanceOnly(...args);
    expect(fs.readFileSync(calendarPath(), 'utf8')).toBe(first);
  });

  it('moves the window forward and keeps entries it did not write', () => {
    fs.mkdirSync(path.dirname(calendarPath()), { recursive: true });
    fs.writeFileSync(calendarPath(), stringify([{ id: 'mine', summary: 'Mine', start: { date: '2026-01-01' } }]));
    seedFinanceOnly('--data-dir=' + dataDir, '--today=2026-12-22');
    seedFinanceOnly('--data-dir=' + dataDir, '--today=2027-01-22');
    const events = readCalendar();
    expect(events.filter((event) => event.id === 'mine')).toHaveLength(1);
    const dates = events.filter((event) => event.id.startsWith(PREFIX)).map((event) => event.id.split('__')[2]);
    expect(dates[0]).toBe('2027-01-08');
    expect(dates.at(-1)).toBe('2027-02-05');
  });

  it('keeps local start times across a daylight-saving change', () => {
    seedFinanceOnly('--data-dir=' + dataDir, '--today=2027-03-14');
    for (const event of readCalendar()) {
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(event.start.dateTime));
      expect(local).toBe(event.id.split('__')[2]);
      expect(Date.parse(event.end.dateTime)).toBeGreaterThan(Date.parse(event.start.dateTime));
    }
  });

  it("writes today's journal entry in the evening, and past entries keep their writers", () => {
    const entries = () => fs.readdirSync(path.join(dataDir, 'users')).flatMap((user) => {
      const file = path.join(dataDir, 'users', user, 'lifelog/journalist/messages.yml');
      return fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')).messages.map(({ timestamp, senderId }) => timestamp.slice(0, 10) + ' ' + senderId) : [];
    });
    const at = (moment) => { seedFinanceOnly('--data-dir=' + dataDir, '--now=' + moment); return entries(); };
    const morning = at('2026-12-22T07:00:00-05:00');
    const evening = at('2026-12-22T21:00:00-05:00');
    expect(evening).toHaveLength(morning.length + 1);
    expect(evening).toEqual(expect.arrayContaining(morning));
    const nextDay = at('2026-12-23T21:00:00-05:00');
    expect(evening.filter((entry) => !nextDay.includes(entry))).toHaveLength(1); // only the oldest day leaves
  });

  it("keeps a visitor's edits and deletions of its own calendar entries", () => {
    seedFinanceOnly('--data-dir=' + dataDir, '--now=2026-12-22T09:00:00-05:00');
    const [first, second, ...rest] = readCalendar();
    fs.writeFileSync(calendarPath(), stringify([{ ...first, summary: 'Changed by a visitor' }, ...rest]));
    seedFinanceOnly('--data-dir=' + dataDir, '--now=2026-12-22T15:00:00-05:00');
    const after = readCalendar();
    expect(after.filter((event) => event.id === first.id).map((event) => event.summary)).toEqual(['Changed by a visitor']);
    expect(after.some((event) => event.id === second.id)).toBe(false);
  });

  it('leaves the demo alone while another run is writing it', async () => {
    const { acquireExclusiveFileLock } = await import(LOCK);
    const lock = await acquireExclusiveFileLock(path.join(dataDir, 'demo-seed.lock'));
    try {
      const run = seedFinanceOnly('--data-dir', dataDir);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('Another run is already writing');
      expect(fs.existsSync(calendarPath())).toBe(false);
    } finally {
      await lock.release();
    }
    seedFinanceOnly('--data-dir', dataDir);
    expect(fs.existsSync(calendarPath())).toBe(true);
  });

  it('refuses a data folder without the demo marker and writes nothing', () => {
    fs.rmSync(path.join(dataDir, 'demo-seed.marker'));
    const run = seedFinanceOnly('--data-dir', dataDir);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Refusing to seed');
    expect(fs.existsSync(calendarPath())).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'demo-seed.lock'))).toBe(false);
  });

  it('writes nothing on a dry run, and rejects a missing value', () => {
    expect(seedFinanceOnly('--data-dir', dataDir, '--dry-run').status).toBe(0);
    expect(fs.existsSync(calendarPath())).toBe(false);
    expect(seed('--data-dir').status).toBe(1);
    expect(seed('--data-dir', dataDir, '--areas=finnance').stderr).toContain('Unknown area: finnance');
  });
});
