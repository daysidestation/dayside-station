import { beforeEach, afterEach, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { YamlSchoolDatastore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlSchoolDatastore.mjs';
import { YamlArcadeGameSessionDatastore } from '../../../__app_modules/games/arcade/server/adapters/persistence/YamlArcadeGameSessionDatastore.mjs';
import { YamlPlaceDatastore } from '../../../__app_modules/household/auto/server/adapters/persistence/YamlPlaceDatastore.mjs';
import { YamlVehicleRecordDatastore } from '../../../__app_modules/household/auto/server/adapters/persistence/YamlVehicleRecordDatastore.mjs';

let root, school, arcade, places, vehicles;
const job = { at: '2026-01-01', pages: 3, userId: 'student' };
const fuel = { date: new Date('2026-01-01'), volumeL: 2, id: 'a' };
const place = { id: 'home', fix: { lat: 1, lon: 2 }, label: 'Here' };
const configService = { getHouseholdPath: key => join(root, key) };
const jobs = 'school/records/print/jobs';
const archive = 'school/records/print/archive';
const evidence = 'gaming/arcade-game-sessions/reconciliation/screen';
function seed(key, bytes) {
  const file = join(root, key + '.yaml');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'guarded-amendment-'));
  school = new YamlSchoolDatastore({ configService });
  arcade = new YamlArcadeGameSessionDatastore({ configService });
  places = new YamlPlaceDatastore({ recordsRoot: root });
  vehicles = new YamlVehicleRecordDatastore({ recordsRoot: root });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const [key, amend] of [
  [jobs, () => school.appendPrintLog(job)],
  [archive, () => { school.appendPrintLog(job); school.archivePrintLogBefore('2026-02-01'); }],
  ['school/runtime/queues/print', () => school.savePrintPending([])],
  ['school/runtime/queues/quiz-requests', () => school.saveQuizRequests([])],
  [evidence, () => arcade.markReconciliationEvidence('screen', { evidenceId: 'new' })],
  ['places', () => places.savePlace(place)],
  ['car/fuel', () => vehicles.saveFuelLog('car', fuel)],
]) {
  test.each(['- id: original\n- broken: [', '', 'places: []', '[null]'])(
    key + ' preserves malformed or misshapen bytes %#', async bytes => {
      const file = seed(key, bytes);
      await expect(Promise.resolve().then(amend)).rejects.toThrow();
      expect(readFileSync(file, 'utf8')).toBe(bytes);
      expect(existsSync(join(root, key + '.yml'))).toBe(false);
      if (key === archive) expect(school.readPrintLog()).toEqual([job]);
    });
}

test('archive retry after copy keeps two identical events and no duplicates', () => {
  const hot = seed(jobs, yaml.dump([job, job]));
  const cold = seed(archive, '[]');
  expect(school.archivePrintLogBefore('2026-02-01')).toBe(2);
  const copied = readFileSync(cold, 'utf8');
  expect(new Set(yaml.load(copied).map(row => row.attemptId)).size).toBe(2);
  writeFileSync(hot, copied);
  new YamlSchoolDatastore({ configService }).archivePrintLogBefore('2026-02-01');
  expect(readFileSync(cold, 'utf8')).toBe(copied);
  expect(school.readPrintLog()).toEqual([]);
});

test('same-turn updates keep siblings, preserve extensions and deduplicate evidence', async () => {
  const file = seed('car/fuel', '[]');
  await Promise.all(['a','b'].map(id => vehicles.saveFuelLog('car', { ...fuel, id })));
  expect(yaml.load(readFileSync(file, 'utf8')).map(row => row.id)).toEqual(['a', 'b']);
  await Promise.all(['home','office'].map(id => places.savePlace({ ...place, id })));
  expect(await places.listPlaces()).toHaveLength(2);
  const mark = id => arcade.markReconciliationEvidence('screen', { evidenceId: id });
  expect(await Promise.all(['a','b','a'].map(mark))).toEqual([true, true, false]);
});

test('an unquoted YAML timestamp stays in the active log when a sibling is archived', () => {
  seed(jobs, '- {at: 2026-01-01, pages: 2}\n- {at: 2026-04-02, pages: 4}');
  expect(school.archivePrintLogBefore('2026-02-01')).toBe(1);
  expect(school.readPrintLog()).toMatchObject([{ pages: 4 }]);
});
