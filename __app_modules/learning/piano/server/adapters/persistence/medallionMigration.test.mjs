import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { expect, it } from 'vitest';
import { migrateMedallionLog, YamlPianoMedallionLogStore } from './YamlPianoMedallionLogStore.mjs';
import { YamlPianoLearnCoachStore } from './YamlPianoLearnCoachStore.mjs';

function fixture(onTestFinished) {
  const usersDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medallion-test-'));
  onTestFinished(() => fs.rmSync(usersDir, { recursive: true, force: true }));
  const dir = path.join(usersDir, 'kid/apps/piano');
  fs.mkdirSync(dir, { recursive: true });
  const source = path.join(dir, 'coin-log.yml');
  const target = path.join(dir, 'medallion-log.yml');
  const log = { schema: 'piano.coin-log/v1', count: 2, seeded: '2026-12-01', created: '2026-11-30',
    laterField: { season: 2 },
    levels: [{ level: 'bronze' }], entries: [{ at: null, metal: 'bronze' }, { at: '2026-12-01', metal: 'silver' }] };
  fs.writeFileSync(source, YAML.stringify(log));
  return { usersDir, dir, source, target, log };
}

it('preserves dated and undated evidence, levels and the original on repeated reads', ({ onTestFinished }) => {
  const { usersDir, source, target, log } = fixture(onTestFinished);
  for (let i = 0; i < 2; i++) expect(new YamlPianoMedallionLogStore({ usersDir }).list('kid')).toEqual(log.entries);
  expect(fs.existsSync(source)).toBe(false);
  expect(YAML.parse(fs.readFileSync(source + '.pre-medallions', 'utf8'))).toEqual(log);
  expect(YAML.parse(fs.readFileSync(target, 'utf8'))).toEqual({ ...log, schema: 'piano.medallion-log/v1' });
  const store = new YamlPianoMedallionLogStore({ usersDir });
  const first = { at: '2026-12-02', metal: 'gold' };
  const second = { at: '2026-12-03', metal: 'bronze' };
  store.append('kid', [first]);
  store.append('kid', [second]);
  expect(YAML.parse(fs.readFileSync(target, 'utf8'))).toEqual({
    ...log, schema: 'piano.medallion-log/v1', count: 4, entries: [...log.entries, first, second],
  });
  const receipts = new YamlPianoLearnCoachStore({ usersDir });
  receipts.savePending('kid', 'song', { earned: [{ coins: log.entries }] });
  expect(receipts.loadPending('kid', 'song')).toEqual({ earned: [{ medallions: log.entries }] });
});

it('holds a conflict or a truncated log without replacing either history', ({ onTestFinished }) => {
  const { dir, source, target, log } = fixture(onTestFinished);
  fs.writeFileSync(target, 'entries: []');
  expect(() => migrateMedallionLog(dir)).toThrow(/Conflicting/);
  fs.writeFileSync(source, YAML.stringify({ ...log, count: 3 }));
  expect(() => migrateMedallionLog(dir)).toThrow(/Invalid/);
  expect(fs.readFileSync(target, 'utf8')).toBe('entries: []');
});

it('appends beside entries with fields it does not know, and refuses a log it cannot use', ({ onTestFinished }) => {
  const { usersDir, source, target } = fixture(onTestFinished);
  fs.rmSync(source);
  const earlier = { at: '2026-12-01', metal: 'silver', laterField: 'kept' };
  fs.writeFileSync(target, YAML.stringify({ schema: 'piano.medallion-log/v1', created: '2026-11-30', seeded: '2026-12-01', count: 1, entries: [earlier] }));
  new YamlPianoMedallionLogStore({ usersDir }).append('kid', [{ at: '2026-12-02', metal: 'gold' }]);
  expect(YAML.parse(fs.readFileSync(target, 'utf8'))).toMatchObject({ created: '2026-11-30', seeded: '2026-12-01', count: 2,
    entries: [earlier, { at: '2026-12-02', metal: 'gold' }] });

  for (const body of ['entries: [ broken', '- at: 2026-12-01\n', '2026-12-01\n', '', 'count: 2\nentries: [{ metal: gold }]\n']) {
    fs.writeFileSync(target, body);
    expect(() => new YamlPianoMedallionLogStore({ usersDir }).append('kid', [{ at: '2026-12-03', metal: 'gold' }])).toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(body);
  }
});
