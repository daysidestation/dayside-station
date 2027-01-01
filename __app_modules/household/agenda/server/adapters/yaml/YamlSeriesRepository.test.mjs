import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import yaml from 'js-yaml';
import path from 'node:path';
import {
  createTempDir, deleteDir, ensureDir, fileExists, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { YamlSeriesRepository } from './YamlSeriesRepository.mjs';
import { Series } from '../../domain/entities/Series.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const HOUSEHOLD = 'home';
const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];

function plain() {
  return {
    id: 'series-a',
    title: 'Series A',
    status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] },
    sections: [{ id: 'opening', title: 'Opening', items: ['item-a'] }],
    items: [{ id: 'item-a', title: 'Item A', target: 'song:1', options: { shuffle: true } }],
    standing: ['user:parent-1'],
    itemAliases: { 'old-a': 'item-a' },
  };
}

describe('YamlSeriesRepository', () => {
  let home;
  let repository;
  const file = () => path.join(home, 'agendas', 'series-a.yml');

  beforeEach(async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-series-'));
    repository = new YamlSeriesRepository({ agendasDir: () => path.join(home, 'agendas') });
  });
  afterEach(() => deleteDir(home));

  it.each(['item order', 'empty options', 'null label'])('allows item edits with legacy %s', async variant => {
    const original = { schema: 'agenda-series/v3', version: 1, ...plain() };
    original.sections[0].items.push('item-b');
    original.items.push({ id: 'item-b', title: 'Item B', target: 'song:2' });
    if (variant === 'item order') original.items.reverse();
    if (variant === 'empty options') original.items[1].options = {};
    if (variant === 'null label') original.items[1].label = null;
    ensureDir(path.dirname(file()));
    writeFile(file(), yaml.dump(original));
    const stored = await repository.get({ householdId: HOUSEHOLD, seriesId: original.id });
    const data = stored.toPlain();
    data.items = data.items.map(row => row.id === 'item-b' ? { ...row, title: 'Edited' } : row);
    await repository.save({ householdId: HOUSEHOLD, series: Series.fromPlain(data), expectedVersion: 1 });
    expect(yaml.load(readTextFromPath(file())).items).toMatchObject([
      { id: 'item-a', options: { shuffle: true } }, { id: 'item-b', title: 'Edited' },
    ]);
  });

  it('preserves series extensions and clears an optional field on a versioned save', async () => {
    const original = { schema: 'agenda-series/v3', version: 1, ...plain(), label: 'Old',
      extension: { values: [1, 'two'] } };
    original.recurrence.source = 'imported';
    ensureDir(path.dirname(file()));
    writeFile(file(), yaml.dump(original));
    const series = await repository.get({ householdId: HOUSEHOLD, seriesId: original.id });
    const changed = Series.fromPlain({ ...series.toPlain(), title: 'Updated', label: null });
    expect(await repository.save({ householdId: HOUSEHOLD, series: changed, expectedVersion: 1 })).toBe(2);
    const saved = yaml.load(readTextFromPath(file()));
    expect(saved).toMatchObject({ version: 2, title: 'Updated', extension: original.extension,
      recurrence: original.recurrence });
    expect(saved).not.toHaveProperty('label');
  });

  it('refuses a changed recurrence with unmodeled rule fields without altering the file', async () => {
    const original = { schema: 'agenda-series/v3', version: 1, ...plain() };
    original.recurrence.rules[0].imported = true;
    ensureDir(path.dirname(file()));
    const bytes = yaml.dump(original);
    writeFile(file(), bytes);
    const series = await repository.get({ householdId: HOUSEHOLD, seriesId: original.id });
    series.apply({ type: 'changeRecurrence', rule: { frequency: 'weekly', day: WEEKDAYS[2] }, since: '2030-02-01' },
      { today: LocalDate.parse('2030-01-10') });
    await expect(repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 1 }))
      .rejects.toMatchObject({ code: 'invalid_document', field: 'series-a.yml' });
    expect(readTextFromPath(file())).toBe(bytes);
  });

  it('refuses malformed series bytes and can save after repair in the same repository', async () => {
    ensureDir(path.dirname(file()));
    const series = Series.fromPlain(plain());
    const broken = 'schema: agenda-series/v3\nversion: 1\nid: series-a\ntitle: [unclosed\n';
    writeFile(file(), broken);
    await expect(repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 1 }))
      .rejects.toMatchObject({ code: 'invalid_document', field: 'series-a.yml' });
    expect(readTextFromPath(file())).toBe(broken);
    writeFile(file(), yaml.dump({ schema: 'agenda-series/v3', version: 1, ...plain() }));
    expect(await repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 1 })).toBe(2);
  });

  it('a missing series is not_found, and exists says so', async () => {
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' })).rejects.toMatchObject({ code: 'not_found' });
    expect(await repository.exists({ householdId: HOUSEHOLD, seriesId: 'series-a' })).toBe(false);
  });

  it('a first save needs expected version 0, writes agendas/<series>.yml and reads back at its version', async () => {
    const series = Series.fromPlain(plain());
    expect(await repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 0 })).toBe(1);
    expect(readTextFromPath(file())).toMatch(/^schema: agenda-series\/v3\nversion: 1\nid: series-a\n/);
    const read = await repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' });
    expect(read.version).toBe(1);
    expect(read.toPlain()).toEqual(series.toPlain());
    expect(read.canonicalItemId('old-a')).toBe('item-a');
  });

  it('a stale expected version is refused and nothing is written (C4)', async () => {
    const series = Series.fromPlain(plain());
    await repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 0 });
    const before = readTextFromPath(file());
    await expect(repository.save({ householdId: HOUSEHOLD, series, expectedVersion: 0 })).rejects.toMatchObject({ code: 'stale_version', field: 'series-a.yml' });
    expect(readTextFromPath(file())).toBe(before);
  });

  it('a meeting-day change is one write of the one series file', async () => {
    await repository.save({ householdId: HOUSEHOLD, series: Series.fromPlain(plain()), expectedVersion: 0 });
    const read = await repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' });
    read.apply({ type: 'changeRecurrence', rule: { frequency: 'weekly', day: WEEKDAYS[2] }, since: '2030-02-01' }, { today: LocalDate.parse('2030-01-10') });
    expect(await repository.save({ householdId: HOUSEHOLD, series: read, expectedVersion: 1 })).toBe(2);
    const again = await repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' });
    expect(again.recurrence.rules).toHaveLength(2);
  });

  it('a malformed series file fails strict, naming the file, and is not rewritten (Review Focus 5)', async () => {
    ensureDir(path.join(home, 'agendas'));
    writeFile(file(), 'schema: agenda-series/v3\nversion: 1\nid: series-a\ntitle: [unclosed\n');
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' })).rejects.toMatchObject({ code: 'invalid_document', field: 'series-a.yml' });
    await expect(repository.save({ householdId: HOUSEHOLD, series: Series.fromPlain(plain()), expectedVersion: 1 })).rejects.toMatchObject({ code: 'invalid_document' });
    expect(readTextFromPath(file())).toContain('[unclosed');
  });

  it('a file for another series or with a bad shape is invalid, never empty', async () => {
    ensureDir(path.join(home, 'agendas'));
    writeFile(file(), 'schema: agenda-series/v3\nversion: 1\nid: series-b\ntitle: B\nrecurrence: {timezone: UTC, rolloverTime: "03:00", rules: []}\n');
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' })).rejects.toMatchObject({ code: 'invalid_document' });
    writeFile(file(), 'schema: agenda-series/v3\nversion: 0\nid: series-a\n');
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: 'series-a' })).rejects.toMatchObject({ code: 'invalid_document' });
  });

  it('refuses a reserved or unsafe series id', async () => {
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: 'config' })).rejects.toMatchObject({ code: 'invalid_id' });
    await expect(repository.get({ householdId: HOUSEHOLD, seriesId: '../x' })).rejects.toMatchObject({ code: 'invalid_id' });
    expect(fileExists(file())).toBe(false);
  });

  it('lists the series files by id, never the settings, the ledger or a folder', async () => {
    expect(await repository.list({ householdId: HOUSEHOLD })).toEqual([]);
    await repository.save({ householdId: HOUSEHOLD, series: Series.fromPlain(plain()), expectedVersion: 0 });
    await repository.save({ householdId: HOUSEHOLD, series: Series.fromPlain({ ...plain(), id: 'series-b' }), expectedVersion: 0 });
    writeFile(path.join(home, 'agendas', 'config.yml'), 'enabled: true\n');
    writeFile(path.join(home, 'agendas', '_housekeeping.yml'), 'steps: {}\n');
    ensureDir(path.join(home, 'agendas', 'series-a'));
    expect(await repository.list({ householdId: HOUSEHOLD })).toEqual(['series-a', 'series-b']);
  });
});
