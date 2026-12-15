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
