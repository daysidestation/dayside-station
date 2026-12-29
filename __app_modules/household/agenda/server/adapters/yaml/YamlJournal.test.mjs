import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  appendTextFile, createTempDir, deleteDir, fileExists, readTextFromPath, truncateFile,
} from '#system/utils/FileIO.mjs';
import { YamlJournal } from './YamlJournal.mjs';
import { isJournal } from '../../application/ports/IJournal.mjs';
import { fixedClock } from '../../testing/commandFakes.mjs';

const HOUSEHOLD = 'home';
const record = (opId, index, state, extra = {}) => ({
  householdId: HOUSEHOLD, seriesId: 'series-a', opId, index, aggregate: 'series', state,
  command: { type: 'renameSection', sectionId: 's', title: `t${index}` }, inverse: { type: 'renameSection', sectionId: 's', title: 'old' },
  fragment: { key: 'section:s', value: { id: 's' } }, expectedVersion: 1, result: {}, ...extra,
});

describe('YamlJournal', () => {
  let home;
  let clock;
  let journal;
  const file = (month, series = 'series-a') => path.join(home, 'agendas', series, 'journal', `${month}.ndjson`);

  beforeEach(async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-journal-'));
    clock = fixedClock('2030-01-06T20:00:00Z');
    journal = new YamlJournal({ agendasDir: () => path.join(home, 'agendas'), householdId: HOUSEHOLD, clock });
  });
  afterEach(() => deleteDir(home));

  it('dateChanges lists the applied commands of one date, newest first, leaving out undone ops and the undos', async () => {
    const at = (opId, index, aggregate, command, extra = {}) => journal.append(record(opId, index, 'applied', { aggregate, command, ...extra }));
    await at('op-1', 0, 'series-a/2030-01-13', { type: 'addItem', item: { title: 'Visitor talk' } });
    await at('op-2', 0, 'series-a/2030-01-13', { type: 'hide', itemId: 'song', hidden: true });
    await at('op-3', 0, 'series-a/2030-01-20', { type: 'setDisplayStart', value: '18:30' });
    await at('op-4', 0, 'series-a/2030-01-13', { type: 'setDisplayStart', value: '19:00' });
    await at('op-4:undo', 0, 'series-a/2030-01-13', { type: 'setDisplayStart', value: null });
    const entries = await journal.dateChanges({ seriesId: 'series-a', date: '2030-01-13' });
    expect(entries.map((entry) => [entry.opId, entry.command.type])).toEqual([['op-2', 'hide'], ['op-1', 'addItem']]);
  });

  it('dateChanges of a date names every meeting that day: a bonus meeting\'s too (Phase 9)', async () => {
    const at = (opId, aggregate, command) => journal.append(record(opId, 0, 'applied', { aggregate, command }));
    await at('op-1', 'series-a/2030-01-13', { type: 'hide', itemId: 'song', hidden: true });
    await at('op-2', 'series-a/2030-01-13-1', { type: 'addBonus', date: '2030-01-13', basis: 'empty', occurrenceId: 'series-a/2030-01-13-1' });
    await at('op-3', 'series-a/2030-01-13-12', { type: 'skip' });
    await at('op-4', 'series-a/2030-01-14', { type: 'skip' });
    const entries = await journal.dateChanges({ seriesId: 'series-a', date: '2030-01-13' });
    expect(entries.map((entry) => entry.opId)).toEqual(['op-3', 'op-2', 'op-1']);
  });

  it('implements IJournal', () => {
    expect(isJournal(journal)).toBe(true);
  });

  it('appends one line per record to agendas/<series>/journal/<yyyy-mm>.ndjson (O9)', async () => {
    await journal.append(record('op-1', 0, 'pending'));
    await journal.append(record('op-1', 0, 'applied', { resultingVersion: 2 }));
    const lines = readTextFromPath(file('2030-01')).trim().split('\n').map((line) => JSON.parse(line));
    expect(lines.map((line) => line.state)).toEqual(['pending', 'applied']);
    expect(lines[0].at).toBe('2030-01-06T20:00:00.000Z');
  });

  it('finds an op in append order, across months and series', async () => {
    await journal.append(record('op-1', 0, 'pending'));
    clock.now = '2030-02-01T10:00:00Z';
    await journal.append(record('op-1', 0, 'applied'));
    await journal.append(record('op-2', 0, 'pending', { seriesId: 'series-b' }));
    expect((await journal.find('op-1')).map((entry) => entry.state)).toEqual(['pending', 'applied']);
    expect(fileExists(file('2030-02', 'series-b'))).toBe(true);
    expect(await journal.find('op-9')).toEqual([]);
  });

  it('inverseOf gives the applied inverses, last command first', async () => {
    await journal.append(record('op-1', 0, 'applied', { inverse: { type: 'a' } }));
    await journal.append(record('op-1', 1, 'applied', { inverse: { type: 'b' } }));
    await journal.append(record('op-1', 2, 'pending', { inverse: { type: 'c' } }));
    expect(await journal.inverseOf('op-1')).toEqual([{ type: 'b' }, { type: 'a' }]);
  });

  it('unfinished lists ops with a pending command, oldest first, never one ended failed or applied', async () => {
    await journal.append(record('op-1', 0, 'pending'));
    await journal.append(record('op-2', 0, 'pending'));
    await journal.append(record('op-2', 0, 'applied'));
    await journal.append(record('op-3', 0, 'pending'));
    await journal.append(record('op-3', 0, 'failed', { error: { code: 'date_taken', message: 'Taken', field: 'date', value: '2030-01-13' } }));
    await journal.append(record('op-4', 0, 'pending'));
    expect(await journal.unfinished()).toEqual(['op-1', 'op-4']);
  });

  it('stores the failed state and its error as written', async () => {
    const error = { code: 'date_taken', message: 'Taken', field: 'date', value: '2030-01-13' };
    await journal.append(record('op-3', 0, 'failed', { error }));
    expect((await journal.find('op-3'))[0]).toMatchObject({ state: 'failed', error });
  });

  it('only consults the op-id retention window (OP_ID_RETENTION_DAYS)', async () => {
    clock.now = '2029-10-01T10:00:00Z';
    await journal.append(record('op-old', 0, 'pending'));
    clock.now = '2030-01-06T20:00:00Z';
    expect(await journal.find('op-old')).toEqual([]);
    expect(await journal.unfinished()).toEqual([]);
  });

  it('a torn last line (a crash mid-append) is skipped and the next record starts on its own line', async () => {
    await journal.append(record('op-1', 0, 'pending'));
    appendTextFile(file('2030-01'), '{"opId":"op-1","ind');
    await journal.append(record('op-1', 0, 'applied'));
    expect((await journal.find('op-1')).map((entry) => entry.state)).toEqual(['pending', 'applied']);
  });

  it('a whole last record that lost only its newline is returned and survives the next append (DS3)', async () => {
    await journal.append(record('op-1', 0, 'pending'));
    const path = file('2030-01');
    const text = readTextFromPath(path);
    truncateFile(path, Buffer.byteLength(text, 'utf8') - 1);
    expect((await journal.find('op-1')).map((entry) => entry.state)).toEqual(['pending']);
    expect(await journal.unfinished()).toEqual(['op-1']);
    await journal.append(record('op-1', 0, 'applied'));
    expect((await journal.find('op-1')).map((entry) => entry.state)).toEqual(['pending', 'applied']);
    expect(readTextFromPath(path).startsWith(text)).toBe(true);
  });

  it('a malformed line that is not the torn last one fails loudly, naming the file', async () => {
    appendTextFile(file('2030-01'), 'not json\n');
    await journal.append(record('op-1', 0, 'pending'));
    await expect(journal.find('op-1')).rejects.toMatchObject({ code: 'invalid_document', field: 'series-a/journal/2030-01.ndjson' });
  });

  it('refuses a record without its series or an op id', async () => {
    await expect(journal.append({ ...record('op-1', 0, 'pending'), seriesId: '../x' })).rejects.toMatchObject({ code: 'invalid_id' });
    await expect(journal.append({ ...record('op-1', 0, 'pending'), householdId: 'other' })).rejects.toMatchObject({ code: 'invalid_id' });
  });
});
