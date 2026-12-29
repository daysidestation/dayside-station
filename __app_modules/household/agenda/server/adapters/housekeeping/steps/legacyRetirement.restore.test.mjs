import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { YamlSeriesRepository } from '../../yaml/YamlSeriesRepository.mjs';
import { SeriesSerialization } from '../../../application/SeriesSerialization.mjs';
import { validateProgram } from '../../../domain/programContract.mjs';
import { goldenProgram, goldenSeries } from '../../../testing/__fixtures__/goldenProgram.mjs';
import { housekeepingSteps } from './index.mjs';

// L18.2: the archive is the only copy of the legacy files, so it has to restore.
// The exercise runs on a disposable copy of a synthetic household.
const STEPS = housekeepingSteps.filter((step) => step.id.startsWith('2026-12-31-'));
const DELETES = STEPS.map((step) => step.id).filter((id) => id.includes('-remove-'));
const LEDGER = '_housekeeping.yml';
const SERIES = {
  schema: 'agenda-series/v3', version: 3, id: 'series-a', title: 'Series A', status: 'active',
  recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }] },
  sections: [{ id: 'main', title: '', items: [] }], items: [], standing: ['user:parent-1'],
};
const LEGACY = {
  'series-a.yml': `# kept by hand\n${yaml.dump(SERIES)}`,
  'series/series-a/series.yml': yaml.dump(goldenSeries()),
  'series/series-a/program.yml': `# comment, CRLF and é survive\r\n${yaml.dump({ ...goldenProgram(), metadata: { resume: false, seconds: 0 } })}`,
  'series/series-a/history.yml': 'held:\n  "2030-01-06": {}\n',
  'series/series-a/program.digest': 'sha256:abc\n',
  'series/series-a/plans/occ-2030-01-06.yml': 'plan_id: occ-2030-01-06\n',
  'series/series-a/plans/_backups/ap_1.yml.bak': Buffer.from([0, 255, 10, 13, 0]),
  'series/series-a/_backups/series.yml.bak': 'old\n',
  'series/series-a/journal/2030-01.ndjson': '{"op":1}\n',
  '_backups/ledger.before.yml': 'old\n',
  '_purged/series-b/series.yml': 'schema: agenda-series/v2\n',
};

let base;
let live;
let at;
const agendas = (home) => path.join(home, 'agendas');
const write = (home, rel, bytes) => {
  const file = path.join(agendas(home), rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};
const bytesOf = (home, rel) => readFileSync(path.join(agendas(home), rel)).toString('base64');
const filesUnder = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : [])
  .filter((entry) => entry.isFile()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
const legacyBytes = (home) => Object.fromEntries(Object.keys(LEGACY).map((rel) => [rel, bytesOf(home, rel)]));
const ledgerOf = (home) => yaml.load(readFileSync(path.join(agendas(home), LEDGER), 'utf8'));
const pass = async (home) => {
  const dir = () => agendas(home);
  const { ran } = await new YamlAgendaHousekeeping({
    agendasDir: dir, householdDir: () => home, steps: STEPS, clock: () => at, logger: { info() {}, warn() {}, error() {} },
    seriesModel: new YamlSeriesRepository({ agendasDir: dir }), serialization: new SeriesSerialization(),
  }).pass({ householdId: 'h' });
  return Object.fromEntries(ran.map((result) => [result.stepId, result.outcome]));
};
/** The documented restore: each archived file goes back to the same path under `agendas/`. */
const restoreByHand = (home) => {
  for (const { id } of STEPS) {
    const archive = path.join(agendas(home), '_archive', id);
    for (const rel of filesUnder(archive)) write(home, rel, readFileSync(path.join(archive, rel)));
  }
};

let before;
let ledgerBefore;
let copy;
beforeEach(async () => {
  base = mkdtempSync(path.join(tmpdir(), 'agenda-restore-'));
  live = path.join(base, 'live');
  for (const [rel, bytes] of Object.entries(LEGACY)) write(live, rel, bytes);
  before = legacyBytes(live);
  at = new Date('2030-01-08T10:00:00Z');
  await pass(live);
  ledgerBefore = readFileSync(path.join(agendas(live), LEDGER));
  write(live, 'series-a/20300113.yml', yaml.dump({
    schema: 'agenda-occurrence/v1', version: 1, id: 'series-a/2030-01-13', origin: 'recurring', status: 'lapsed',
    closed: { at: '2030-01-14T03:00:00.000Z', on: '2030-01-14' },
  }));
  at = new Date('2030-01-14T03:05:00Z');
  const ran = await pass(live);
  for (const id of DELETES) expect(ran[id], id).toBe('done');
  expect(existsSync(path.join(agendas(live), 'series'))).toBe(false);
  copy = path.join(base, 'copy');
  cpSync(live, copy, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('restoring the retired agenda files from the archive (L18.2)', () => {
  it('puts every legacy file back byte for byte, and the program and series still read as their old shapes', () => {
    restoreByHand(copy);
    expect(legacyBytes(copy)).toEqual(before);
    const old = (name) => yaml.load(readFileSync(path.join(agendas(copy), 'series/series-a', name), 'utf8'));
    const program = old('program.yml');
    expect(program).toEqual({ ...goldenProgram(), metadata: { resume: false, seconds: 0 } });
    expect(validateProgram(program)).toMatchObject({ valid: true });
    expect(old('series.yml')).toEqual(goldenSeries());
    // The live household was not touched by the exercise.
    expect(existsSync(path.join(agendas(live), 'series'))).toBe(false);
  });

  it('with the ledger left as it is, this build leaves the restored files alone', async () => {
    restoreByHand(copy);
    at = new Date('2030-01-21T03:05:00Z');
    expect(await pass(copy)).toEqual({});
    expect(legacyBytes(copy)).toEqual(before);
  });

  it('with the ledger from before the deletes, this build retires them again and the archive still holds every byte', async () => {
    restoreByHand(copy);
    writeFileSync(path.join(agendas(copy), LEDGER), ledgerBefore);
    expect(Object.keys(ledgerOf(copy).steps)).toEqual(['2026-12-31-series-options', '2026-12-31-series-only-since']);
    const again = await pass(copy);
    for (const id of DELETES) expect(again[id], id).toBe('done');
    expect(existsSync(path.join(agendas(copy), 'series'))).toBe(false);
    restoreByHand(copy);
    expect(legacyBytes(copy)).toEqual(before);
  });
});
