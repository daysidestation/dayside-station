import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '../files/DataService.mjs';
import { YamlDismissedItemsStore } from './YamlDismissedItemsStore.mjs';
import { YamlSelectionTrackingStore } from './YamlSelectionTrackingStore.mjs';
import { YamlWeatherDatastore } from './YamlWeatherDatastore.mjs';

const dismissed = 'feed/dismissed';
const tracking = 'current/feed/_selection_tracking';
const day = '2026-12-04';
const history = 'weather/log/' + day;
const reading = { current: { time: day + ' 09:00:00', temp: 15 }, now: 'now' };
let root, household, user, dismissals, selections, weather;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-weather-'));
  const dataService = new DataService({ configService: {
    getHouseholdPath: (name, id) => path.join(root, id ?? 'default', name),
    getDataDir: () => root,
  } });
  ({ household, user } = dataService);
  const logger = { error: vi.fn() };
  dismissals = new YamlDismissedItemsStore({ dataService, logger });
  selections = new YamlSelectionTrackingStore({ dataService, logger });
  weather = new YamlWeatherDatastore({ dataService, householdId: 'test-home', logger });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function plant(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

describe('dismissed items', () => {
  it('retains recent dismissals and only prunes expired entries on load', () => {
    const recent = Math.floor(Date.now() / 1000) - 300;
    household.write(dismissed, { old: 1, keep: recent });
    expect(dismissals.load()).toEqual(new Set(['keep']));
    expect(dismissals.add(['new'])).toBe(1);
    expect(household.read(dismissed)).toEqual({ keep: recent, new: expect.any(Number) });
    expect(dismissals.load()).toEqual(new Set(['keep', 'new']));
  });

  it('refuses to prune or update damaged dismissal history', () => {
    const file = household.resolvePath(dismissed);
    for (const original of ['[', 'null', '[]', 'old: damaged']) {
      plant(file, original);
      dismissals.clearCache();
      expect(dismissals.load()).toEqual(new Set());
      expect(() => dismissals.add(['new'])).toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(original);
    }
  });

  it('does not publish a dismissal after a failed save', () => {
    expect(dismissals.load()).toEqual(new Set());
    vi.spyOn(household, 'writeAtomic').mockReturnValueOnce(false);
    expect(() => dismissals.add(['new'])).toThrow();
    expect(dismissals.load()).toEqual(new Set());
    expect(dismissals.add(['new'])).toBe(1);
  });
});

describe('selection counts', () => {
  it('keeps earlier counts and extra fields for the selected user', async () => {
    user.write(tracking, { row: { count: 3, extra: { imported: true } }, other: { count: 7 } }, 'reader');
    await selections.incrementBatch(['row', 'new'], 'reader');
    expect(user.read(tracking, 'reader')).toMatchObject({
      row: { count: 4, extra: { imported: true } }, new: { count: 1 }, other: { count: 7 },
    });
    expect(user.read(tracking, 'sibling')).toBeNull();
  });

  it('refuses to reset damaged selection counts', async () => {
    const file = user.resolvePath(tracking, 'reader');
    for (const original of ['[', 'null', '[]', 'row: null', 'row: { count: bad }']) {
      plant(file, original);
      await expect(selections.incrementBatch(['new'], 'reader')).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(original);
    }
  });

  it('reports a failed count update without inflating the next one', async () => {
    vi.spyOn(user, 'writeAtomic').mockReturnValueOnce(false);
    await expect(selections.incrementBatch(['row'], 'reader')).rejects.toThrow();
    await selections.incrementBatch(['row'], 'reader');
    expect((await selections.getAll('reader')).get('row').count).toBe(1);
  });
});

describe('daily weather', () => {
  it('accepts an unquoted YAML day and keeps the earlier reading and extra fields', async () => {
    plant(household.resolvePath(history, 'test-home'), 'date: 2026-12-04\ntemp: 7\nextra: sensor\n');
    await weather.save(reading);
    expect(await weather.loadDate(day)).toMatchObject({ date: day, low: 7, high: 15, extra: 'sensor' });
  });

  it('retains earlier extremes, a legacy temperature and extra weather fields', async () => {
    household.write(history, { date: day, temp: 7, extra: 'sensor' }, 'test-home');
    await weather.save(reading);
    expect(await weather.loadDate(day)).toMatchObject({ date: day, low: 7, high: 15, extra: 'sensor' });
    await weather.save({ ...reading, current: { ...reading.current, temp: 12 } });
    expect(await weather.loadDate(day)).toMatchObject({ low: 7, high: 15, temp: 12 });
  });

  it('refuses to replace a damaged day or a different date', async () => {
    const file = household.resolvePath(history, 'test-home');
    for (const original of ['[', 'null', '[]', '{}', 'high: x\nlow: 2', 'date: other\ntemp: 3',
      'date: 2026-12-03\ntemp: 7', 'date: 2026-12-04T13:30:00Z\ntemp: 7']) {
      plant(file, original);
      await expect(weather.save(reading)).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(original);
    }
  });

  it('reports a failed history write and allows a retry', async () => {
    const write = household.writeAtomic.bind(household);
    vi.spyOn(household, 'writeAtomic').mockImplementation((name, ...args) => name === history ? false : write(name, ...args));
    await expect(weather.save(reading)).rejects.toThrow();
    expect(await weather.loadDate(day)).toBeNull();
    household.writeAtomic.mockRestore();
    await weather.save(reading);
    expect(await weather.loadDate(day)).toMatchObject({ low: 15, high: 15 });
  });
});

it('preserves unavailable links for dismissals, selection counts and daily weather observations', async () => {
  const files = [
    household.resolvePath(dismissed),
    user.resolvePath(tracking, 'reader'),
    household.resolvePath(history, 'test-home'),
  ];
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync('absent.yml', file);
  }
  expect(dismissals.load()).toEqual(new Set());
  expect(await selections.getAll('reader')).toEqual(new Map());
  expect(await weather.loadDate(day)).toBeNull();
  expect(() => dismissals.add(['new'])).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
  await expect(selections.incrementBatch(['new'], 'reader')).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
  await expect(weather.save(reading)).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
  for (const file of files) expect(fs.readlinkSync(file)).toBe('absent.yml');
});

it('leaves all three records untouched on a read failure', async () => {
  const denied = () => { throw Object.assign(new Error('read denied'), { code: 'EACCES' }); };
  vi.spyOn(household, 'readStrictEntry').mockImplementation(denied);
  vi.spyOn(user, 'readStrictEntry').mockImplementation(denied);
  const householdWrites = vi.spyOn(household, 'writeAtomic');
  const userWrites = vi.spyOn(user, 'writeAtomic');
  expect(dismissals.load()).toEqual(new Set());
  expect(() => dismissals.add(['new'])).toThrow(/read denied/);
  await expect(selections.incrementBatch(['new'], 'reader')).rejects.toMatchObject({ code: 'EACCES' });
  await expect(weather.save(reading)).rejects.toMatchObject({ code: 'EACCES' });
  expect(userWrites).not.toHaveBeenCalled();
  expect(householdWrites.mock.calls.map(([name]) => name)).toEqual(['weather/current']);
});
