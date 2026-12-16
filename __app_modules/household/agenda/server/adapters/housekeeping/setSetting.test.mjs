import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir, ensureDir, fileExists, readTextFromPath, writeFile } from '#system/utils/FileIO.mjs';
import { YamlAgendaHousekeeping } from './YamlAgendaHousekeeping.mjs';

let home;
let logs;
let housekeeping;
const config = () => path.join(home, 'agendas', 'config.yml');
beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-setting-'));
  ensureDir(path.join(home, 'agendas'));
  writeFile(config(), '# agenda settings\nenabled: true\nmaterializer: series\n');
  logs = [];
  housekeeping = new YamlAgendaHousekeeping({
    pathForHousehold: () => home, steps: [], clock: () => new Date('2030-01-03T12:34:56Z'),
    logger: { info: (event, data) => logs.push({ event, data }), warn() {}, error() {} },
  });
});
afterEach(() => deleteDir(home));

it('sets one agenda setting through setYamlKey: comments kept, the old file archived, the change logged', async () => {
  const result = await housekeeping.setSetting({ householdId: 'h', key: 'materializer', value: 'legacy', actor: 'parent-1' });
  expect(readTextFromPath(config())).toBe('# agenda settings\nenabled: true\nmaterializer: legacy\n');
  expect(result).toMatchObject({ changed: true, archivedTo: '_archive/settings-20300103123456/config.yml' });
  expect(fileExists(path.join(home, 'agendas', '_archive', 'settings-20300103123456', 'config.yml'))).toBe(true);
  expect(logs.find((line) => line.event === 'agenda.settings.set').data).toEqual({ key: 'materializer', value: 'legacy', actor: 'parent-1' });
  expect(await housekeeping.setSetting({ householdId: 'h', key: 'materializer', value: 'legacy' })).toMatchObject({ changed: false });
});

it('archives a series file and its date folder, verified, before a planner switch; deletes nothing', async () => {
  writeFile(path.join(home, 'agendas', 'series-a.yml'), 'schema: agenda-series/v3\n');
  ensureDir(path.join(home, 'agendas', 'series-a'));
  writeFile(path.join(home, 'agendas', 'series-a', '20300106.yml'), 'status: skipped\n');
  const result = await housekeeping.archiveSeriesFiles({ householdId: 'h', seriesId: 'series-a' });
  const archived = path.join(home, 'agendas', '_archive', 'planner-20300103123456');
  expect(result).toEqual({ archivedTo: '_archive/planner-20300103123456', archived: ['series-a.yml', 'series-a'] });
  expect(readTextFromPath(path.join(archived, 'series-a.yml'))).toBe('schema: agenda-series/v3\n');
  expect(readTextFromPath(path.join(archived, 'series-a', '20300106.yml'))).toBe('status: skipped\n');
  expect(fileExists(path.join(home, 'agendas', 'series-a', '20300106.yml'))).toBe(true);
});
