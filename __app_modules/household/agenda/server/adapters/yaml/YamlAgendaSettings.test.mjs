import { afterEach, beforeEach, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir, ensureDir, writeFile } from '#system/utils/FileIO.mjs';
import { YamlAgendaSettings } from './YamlAgendaSettings.mjs';

let home;
let logs;
let settings;
const write = (text) => { ensureDir(path.join(home, 'agendas')); writeFile(path.join(home, 'agendas', 'config.yml'), text); };
beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-settings-'));
  logs = [];
  settings = new YamlAgendaSettings({ pathForHousehold: () => home, logger: { warn: (event, data) => logs.push({ event, data }) } });
});
afterEach(() => deleteDir(home));

it('reads the flag from the file as it is now, so a step that sets it takes effect without a restart', () => {
  write('enabled: true\n');
  expect(settings.materializer('h')).toBe('legacy');
  write('enabled: true\nmaterializer: series\n');
  expect(settings.materializer('h')).toBe('series');
});

it('anything but exactly series is legacy; a missing file is legacy; a malformed one is legacy and logged once', () => {
  expect(settings.materializer('h')).toBe('legacy');
  write('materializer: Series\n');
  expect(settings.materializer('h')).toBe('legacy');
  write('materializer: [\n');
  expect(settings.materializer('h')).toBe('legacy');
  expect(settings.materializer('h')).toBe('legacy');
  expect(logs.map((line) => line.event)).toEqual(['agenda.settings.unreadable']);
});

it('held_reads is closed only when the file says exactly closed, read as the file is now', () => {
  expect(settings.heldReads('h')).toBe('legacy');
  write('materializer: series\n');
  expect(settings.heldReads('h')).toBe('legacy');
  write('materializer: series\nheld_reads: closed\n');
  expect(settings.heldReads('h')).toBe('closed');
  expect(settings.materializer('h')).toBe('series');
  write('held_reads: Closed\n');
  expect(settings.heldReads('h')).toBe('legacy');
  write('held_reads: [\n');
  expect(settings.heldReads('h')).toBe('legacy');
});

it('planner is series only when the file says exactly series (Phase 10), read as the file is now', () => {
  expect(settings.planner('h')).toBe('program');
  write('materializer: series\nheld_reads: closed\n');
  expect(settings.planner('h')).toBe('program');
  write('materializer: series\nheld_reads: closed\nplanner: Series\n');
  expect(settings.planner('h')).toBe('program');
  write('materializer: series\nheld_reads: closed\nplanner: series\n');
  expect(settings.planner('h')).toBe('series');
});
