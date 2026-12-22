import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SCRIPT = path.join(ROOT, 'tools/config/seed-demo-activity.mjs');
const TEMPLATE = path.join(ROOT, '__docs/configuration/demo/data');
const PREFIX = 'dayside-demo-seed__';

let work;
let dataDir;
const seed = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const calendarPath = () => path.join(dataDir, 'household/calendar/calendar.yml');
const readCalendar = () => parse(fs.readFileSync(calendarPath(), 'utf8'));

beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-demo-'));
  dataDir = path.join(work, 'data');
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, [
    'HOUSEHOLD_NAME=The March Family', 'TIMEZONE=America/New_York',
    'PUBLIC_HOST=dayside.example.com', 'LAN_HOST=192.0.2.20:3111', '',
  ].join('\n'));
  const rendered = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), TEMPLATE, dataDir, values], { encoding: 'utf8' });
  expect(rendered.stderr).toBe('');
});
afterEach(() => fs.rmSync(work, { recursive: true, force: true }));

describe('seed-demo-activity', () => {
  it('seeds the rendered demo with the documented command', () => {
    const run = seed('--data-dir', dataDir);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(readCalendar().length).toBeGreaterThanOrEqual(29);
  });

  it('fills Finance with two years the app can compile', () => {
    seed('--data-dir=' + dataDir, '--today=2026-12-22');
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
    seed(...args);
    const first = fs.readFileSync(calendarPath(), 'utf8');
    seed(...args);
    expect(fs.readFileSync(calendarPath(), 'utf8')).toBe(first);
  });

  it('moves the window forward and keeps entries it did not write', () => {
    fs.mkdirSync(path.dirname(calendarPath()), { recursive: true });
    fs.writeFileSync(calendarPath(), stringify([{ id: 'mine', summary: 'Mine', start: { date: '2026-01-01' } }]));
    seed('--data-dir=' + dataDir, '--today=2026-12-22');
    seed('--data-dir=' + dataDir, '--today=2027-01-22');
    const events = readCalendar();
    expect(events.filter((event) => event.id === 'mine')).toHaveLength(1);
    const dates = events.filter((event) => event.id.startsWith(PREFIX)).map((event) => event.id.split('__')[2]);
    expect(dates[0]).toBe('2027-01-08');
    expect(dates.at(-1)).toBe('2027-02-05');
  });

  it('keeps local start times across a daylight-saving change', () => {
    seed('--data-dir=' + dataDir, '--today=2027-03-14');
    for (const event of readCalendar()) {
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(event.start.dateTime));
      expect(local).toBe(event.id.split('__')[2]);
      expect(Date.parse(event.end.dateTime)).toBeGreaterThan(Date.parse(event.start.dateTime));
    }
  });

  it('refuses a data folder without the demo marker and writes nothing', () => {
    fs.rmSync(path.join(dataDir, 'demo-seed.marker'));
    const run = seed('--data-dir', dataDir);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Refusing to seed');
    expect(fs.existsSync(calendarPath())).toBe(false);
  });

  it('writes nothing on a dry run, and rejects a missing value', () => {
    expect(seed('--data-dir', dataDir, '--dry-run').status).toBe(0);
    expect(fs.existsSync(calendarPath())).toBe(false);
    expect(seed('--data-dir').status).toBe(1);
  });
});
