import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { housekeepingSteps } from './index.mjs';
import seriesOptions from './2026-12-31-series-options.mjs';
import seriesOnlySince from './2026-12-31-series-only-since.mjs';
import removeWrittenLists from './2026-12-31-remove-written-lists.mjs';
import removeProgramFiles from './2026-12-31-remove-program-files.mjs';
import removeLegacyBackups from './2026-12-31-remove-legacy-backups.mjs';
import removeLegacyPurged from './2026-12-31-remove-legacy-purged.mjs';
import removeLegacySeriesFiles from './2026-12-31-remove-legacy-series-files.mjs';
import removeLegacySeriesFolder from './2026-12-31-remove-legacy-series-folder.mjs';

const STEPS = [seriesOptions, seriesOnlySince, removeWrittenLists, removeProgramFiles, removeLegacyBackups, removeLegacyPurged, removeLegacySeriesFiles, removeLegacySeriesFolder];
const DELETES = STEPS.slice(2).map((step) => step.id);

const SERIES = {
  schema: 'agenda-series/v3', version: 3, id: 'series-a', title: 'Series A', status: 'active',
  recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }] },
  sections: [{ id: 'main', title: '', items: [] }], items: [], standing: ['user:parent-1'],
};
const LEGACY = {
  'series/series-a/program.yml': yaml.dump({ schema: 'agenda-program/v1', metadata: { resume: false, seconds: 0, fixed_order: true }, rows: {} }),
  'series/series-a/history.yml': 'held: {}\n',
  'series/series-a/program.digest': 'sha256:abc\n',
  'series/series-a/series.yml': 'schema: agenda-series/v2\n',
  'series/series-a/plans/occ-2030-01-06.yml': 'plan_id: occ-2030-01-06\n',
  'series/series-a/plans/_backups/ap_1.yml.bak': 'old\n',
  'series/series-a/plans/_rescheduled/occ-2030-01-13.yml': 'moved\n',
  'series/series-a/_backups/series.yml.bak': 'old\n',
  'series/series-a/journal/2030-01.ndjson': '{"op":1}\n',
  '_backups/ledger.before.yml': 'old\n',
  '_purged/series-b/series.yml': 'schema: agenda-series/v2\n',
  '_purged/series-b/program.yml': 'rows: {}\n',
};

let home;
let root;
let at;
let logs;
const write = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => existsSync(path.join(root, rel));
const runner = (steps = STEPS) => new YamlAgendaHousekeeping({
  pathForHousehold: () => home, steps, clock: () => at,
  logger: { info() {}, warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) },
});
const pass = async (steps) => Object.fromEntries((await runner(steps).pass({ householdId: 'h' })).ran.map((result) => [result.stepId, result]));
/** The meeting of `date` closes at `closedAt`, as the job closes it. */
const closeMeeting = (date, closedAt) => write(`series-a/${date.replaceAll('-', '')}.yml`, yaml.dump({
  schema: 'agenda-occurrence/v1', version: 1, id: `series-a/${date}`, origin: 'recurring', status: 'lapsed', closed: { at: closedAt, on: closedAt.slice(0, 10) },
}));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'agenda-retire-'));
  root = path.join(home, 'agendas');
  mkdirSync(root);
  at = new Date('2030-01-08T10:00:00Z');
  logs = [];
  write('series-a.yml', yaml.dump(SERIES));
  for (const [rel, text] of Object.entries(LEGACY)) write(rel, text);
  // A meeting closed before this build ran does not start the deletes.
  closeMeeting('2030-01-06', '2030-01-07T03:00:00.000Z');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('Phase 10 legacy-file retirement', () => {
  it('copies the program play options into the series file at once, keeping what the series already says', async () => {
    write('series-a.yml', yaml.dump({ ...SERIES, options: { seconds: 30 } }));
    const ran = await pass();
    expect(ran['2026-12-31-series-options'].outcome).toBe('done');
    expect(yaml.load(read('series-a.yml'))).toEqual({ ...SERIES, options: { resume: false, seconds: 30, fixed_order: true } });
    expect(read('_archive/2026-12-31-series-options/series-a.yml')).toBe(yaml.dump({ ...SERIES, options: { seconds: 30 } }));
  });

  it('deletes nothing until a meeting closes after the marker, and never warns of the wait', async () => {
    const first = await pass();
    expect(first[seriesOnlySince.id].outcome).toBe('done');
    for (const id of DELETES) expect(first[id].outcome).toBe('pending');
    for (const rel of Object.keys(LEGACY)) expect(exists(rel)).toBe(true);
    at = new Date('2030-01-12T10:00:00Z');
    await pass();
    expect(logs.filter((line) => line.event === 'agenda.housekeeping.still_pending')).toEqual([]);
    for (const rel of Object.keys(LEGACY)) expect(exists(rel)).toBe(true);
  });

  it('once a meeting has closed since, archives every legacy file byte for byte and deletes it; a re-run is a noop', async () => {
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    const ran = await pass();
    for (const id of DELETES) expect(ran[id].outcome, id).toBe('done');
    expect(readdirSync(root).sort()).toEqual(['_archive', '_housekeeping.yml', '_purged', 'series-a', 'series-a.yml']);
    expect(readdirSync(path.join(root, '_purged'))).toEqual([]);
    const archived = (step, rel) => read(`_archive/${step}/${rel}`);
    expect(archived(removeWrittenLists.id, 'series/series-a/plans/occ-2030-01-06.yml')).toBe(LEGACY['series/series-a/plans/occ-2030-01-06.yml']);
    expect(archived(removeWrittenLists.id, 'series/series-a/plans/_rescheduled/occ-2030-01-13.yml')).toBe(LEGACY['series/series-a/plans/_rescheduled/occ-2030-01-13.yml']);
    for (const name of ['program.yml', 'history.yml', 'program.digest']) {
      expect(archived(removeProgramFiles.id, `series/series-a/${name}`)).toBe(LEGACY[`series/series-a/${name}`]);
    }
    expect(archived(removeLegacyBackups.id, 'series/series-a/_backups/series.yml.bak')).toBe(LEGACY['series/series-a/_backups/series.yml.bak']);
    expect(archived(removeLegacyBackups.id, '_backups/ledger.before.yml')).toBe(LEGACY['_backups/ledger.before.yml']);
    expect(archived(removeLegacyPurged.id, '_purged/series-b/program.yml')).toBe(LEGACY['_purged/series-b/program.yml']);
    expect(archived(removeLegacySeriesFiles.id, 'series/series-a/series.yml')).toBe(LEGACY['series/series-a/series.yml']);
    expect(archived(removeLegacySeriesFolder.id, 'series/series-a/journal/2030-01.ndjson')).toBe(LEGACY['series/series-a/journal/2030-01.ndjson']);
    // The series file and its date files are untouched (apart from the options).
    expect(exists('series-a/20300113.yml')).toBe(true);
    // A fresh ledger (a crash before it was saved) finds nothing left to do.
    rmSync(path.join(root, '_housekeeping.yml'));
    const again = await pass();
    for (const step of STEPS.filter((step) => step !== seriesOnlySince)) expect(again[step.id].outcome, step.id).toBe('noop');
  });

  it('keeps a purged series of the new shape', async () => {
    write('_purged/series-c-20300101T000000Z/series-c.yml', yaml.dump({ ...SERIES, id: 'series-c' }));
    await pass();
    at = new Date('2030-01-14T03:05:00Z');
    closeMeeting('2030-01-13', '2030-01-14T03:00:00.000Z');
    await pass();
    expect(readdirSync(path.join(root, '_purged'))).toEqual(['series-c-20300101T000000Z']);
  });

  it('a household without the legacy tree has nothing to wait for', async () => {
    rmSync(path.join(root, 'series'), { recursive: true });
    rmSync(path.join(root, '_backups'), { recursive: true });
    rmSync(path.join(root, '_purged'), { recursive: true });
    const ran = await pass();
    for (const id of DELETES) expect(ran[id].outcome, id).toBe('noop');
  });

  it('runs after every earlier step, in order', () => {
    const ids = housekeepingSteps.map((step) => step.id);
    expect(ids.slice(ids.indexOf(seriesOptions.id), ids.indexOf(seriesOptions.id) + STEPS.length)).toEqual(STEPS.map((step) => step.id));
    expect(ids.indexOf(seriesOptions.id)).toBeGreaterThan(ids.indexOf('2026-12-30-planner-series'));
  });
});
