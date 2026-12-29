// SD07.4: a rider whose stored series cannot be read has UNKNOWN effort. Taking
// that for no effort folded a real ride into somebody else and dropped the rider.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { heal, sweep } from './heal.mjs';

const DATE = '2026-10-10';
const ID = '20261010100000';
const MALFORMED = '[[140,20],[null,';
let baseDir;
let file;

const record = (timezone, over = {}) => ({
  sessionId: ID, timezone,
  participants: { 'rider-a': { display_name: 'Rider A' }, 'rider-b': { display_name: 'Rider B' }, ghost: { display_name: 'Ghost' } },
  entities: [
    { entityId: 'e1', profileId: 'rider-b', deviceId: 'D1', startTime: 1000, endTime: 100000, status: 'superseded' },
    { entityId: 'e2', profileId: 'rider-a', deviceId: 'D1', startTime: 100000, endTime: null, status: 'active' },
  ],
  timeline: {
    interval_seconds: 5,
    series: {
      'rider-a:hr': '[[null,20],[140,20]]', 'rider-a:rings': '[[0,21],[38,19]]',
      'rider-b:hr': MALFORMED, 'rider-b:rings': '[[0,', 'rider-b:beats': '[[0,20],[90,20]]',
    },
  },
  summary: { participants: { 'rider-b': { rings: 12, hr_avg: 131 } } },
  ...over,
});

const store = (value) => writeFile(file, yaml.dump(value, { lineWidth: -1 }), 'utf8');

beforeEach(async () => {
  baseDir = await mkdtemp(path.join(tmpdir(), 'heal-unreadable-'));
  const dir = path.join(baseDir, 'data', 'household', 'fitness', 'log', DATE);
  await mkdir(dir, { recursive: true });
  file = path.join(dir, `${ID}.yml`);
});
afterEach(() => rm(baseDir, { recursive: true, force: true }));

describe.each(['UTC', 'America/Los_Angeles'])('a malformed rider beside a valid rider, clock in %s (SD07.4)', (zone) => {
  const before = process.env.TZ;
  beforeEach(() => { process.env.TZ = zone; });
  afterEach(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });

  it('sets the unreadable rider aside and plans only what can be read', async () => {
    await store(record(zone));
    const { plan } = await heal(DATE, ID, { baseDir });
    expect(plan.quarantined).toEqual([{ occupantId: 'rider-b', series: ['rider-b:hr', 'rider-b:rings'] }]);
    expect(plan.transfers).toEqual([]);
    expect(plan.removedOccupants).toEqual(['ghost']);
  });

  it('applying it keeps the rider, the stored text and the stored summary', async () => {
    await store(record(zone));
    expect((await heal(DATE, ID, { baseDir, apply: true })).changed).toBe(true);
    const after = yaml.load(await readFile(file, 'utf8'));
    expect(Object.keys(after.participants).sort()).toEqual(['rider-a', 'rider-b']);
    expect(after.entities.map((e) => e.profileId)).toEqual(['rider-b', 'rider-a']);
    expect(after.timeline.series['rider-b:hr']).toBe(MALFORMED);
    expect(after.timeline.series['rider-b:rings']).toBe('[[0,');
    expect(after.timeline.series['rider-b:beats']).toBe('[[0,20],[90,20]]');
    expect(after.summary.participants['rider-b']).toEqual({ rings: 12, hr_avg: 131 });
    expect(after.summary.participants['rider-a'].rings).toBe(38);
    expect((await heal(DATE, ID, { baseDir })).plan.needsHeal).toBe(false);
  });
});

describe('unreadable effort (SD07.4)', () => {
  it('nobody else is folded into a rider who cannot be read', async () => {
    const value = record('UTC');
    value.timeline.series['rider-a:hr'] = '[[null,20],[140,1]]';
    value.timeline.series['rider-a:rings'] = '[[0,40]]';
    await store(value);
    const { plan } = await heal(DATE, ID, { baseDir });
    expect(plan.transfers).toEqual([]);
    expect(plan.removedOccupants).toEqual([]);
  });

  it.each([
    ['a mapping', { a: 1 }],
    ['a run with no usable length', '[[140,"x"],140]'],
    ['text among the heart rates', '["fast",140]'],
  ])('%s is unreadable too', async (_, hr) => {
    const value = record('UTC');
    value.timeline.series = { ...value.timeline.series, 'rider-b:hr': hr, 'rider-b:rings': '[[0,40]]' };
    await store(value);
    expect((await heal(DATE, ID, { baseDir })).plan.quarantined).toEqual([{ occupantId: 'rider-b', series: ['rider-b:hr'] }]);
  });

  it('a sweep names the session even when nothing in it can be healed', async () => {
    const value = record('UTC');
    delete value.participants.ghost;
    await store(value);
    const { candidates, unreadable } = await sweep({ baseDir });
    expect(candidates).toEqual([]);
    expect(unreadable).toEqual([{ date: DATE, sessionId: ID, quarantined: [{ occupantId: 'rider-b', series: ['rider-b:hr', 'rider-b:rings'] }] }]);
  });

  it('refuses a reassignment from or to a rider who cannot be read', async () => {
    await store(record('UTC'));
    await expect(heal(DATE, ID, { baseDir, reassign: [{ from: 'rider-b', to: 'rider-c' }] })).rejects.toThrow(/cannot be read/);
    await expect(heal(DATE, ID, { baseDir, reassign: [{ from: 'rider-a', to: 'rider-b' }] })).rejects.toThrow(/cannot be read/);
  });
});
