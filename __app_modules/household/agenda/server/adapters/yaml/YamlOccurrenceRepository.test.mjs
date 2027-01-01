import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import yaml from 'js-yaml';
import path from 'node:path';
import {
  createTempDir, deleteDir, ensureDir, fileExists, readTextFromPath, writeFile,
} from '#system/utils/FileIO.mjs';
import { YamlOccurrenceRepository } from './YamlOccurrenceRepository.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { HeldRecord } from '../../domain/entities/HeldRecord.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';

const HOUSEHOLD = 'home';
const id = (date, sequence = 0) => OccurrenceId.of('series-a', date, sequence);

function held(date, on) {
  const occurrence = Occurrence.planned(id(date));
  occurrence.markLaunched(new Date(`${date}T20:00:00Z`));
  occurrence.close('held', {
    at: new Date(`${on}T03:00:00Z`),
    on: LocalDate.parse(on),
    snapshot: HeldRecord.from({
      heldAt: `${on}T03:00:00Z`, heldOn: on, heldLate: false,
      items: [{ itemId: 'item-a', title: 'Item A', value: `song:${date}` }],
      participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1', avatar: null } }],
      played: { 'item-a': { value: `song:${date}`, cursor: `song:${date}` } },
    }),
  });
  return occurrence;
}

describe('YamlOccurrenceRepository', () => {
  let home;
  let repository;
  const file = (stem) => path.join(home, 'agendas', 'series-a', `${stem}.yml`);

  beforeEach(async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-occurrences-'));
    repository = new YamlOccurrenceRepository({ agendasDir: () => path.join(home, 'agendas') });
  });
  afterEach(() => deleteDir(home));

  it('preserves occurrence extensions through a note change and default cleanup', async () => {
    const date = id('2030-01-06', 1);
    const target = file('20300106-1');
    const original = { schema: 'agenda-occurrence/v1', version: 1, id: date.toString(),
      note: 'Old', extension: { imported: true } };
    ensureDir(path.dirname(target));
    writeFile(target, yaml.dump(original));
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: date });
    occurrence.apply({ type: 'setNote', value: null });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 1, removeDefault: true })).toBe(2);
    const saved = yaml.load(readTextFromPath(target));
    expect(saved).toMatchObject({ id: date.toString(), version: 2, extension: original.extension });
    expect(saved).not.toHaveProperty('note');
  });

  it('does not delete a default date bearing only nested extension data', async () => {
    const date = id('2030-01-06');
    const target = file('20300106');
    ensureDir(path.dirname(target));
    writeFile(target, yaml.dump({ schema: 'agenda-occurrence/v1', version: 1,
      id: date.toString(), presence: { imported: true } }));
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: date });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 1, removeDefault: true })).toBe(2);
    expect(yaml.load(readTextFromPath(target)).presence).toEqual({ imported: true });
  });

  it('preserves the original held snapshot extensions when resaving a closed date', async () => {
    const occurrence = held('2030-01-06', '2030-01-07');
    const target = file('20300106');
    await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 });
    const original = yaml.load(readTextFromPath(target));
    original.held.items[0].imported = { source: 'legacy' };
    writeFile(target, yaml.dump(original));
    const read = await repository.get({ householdId: HOUSEHOLD, occurrenceId: occurrence.id });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence: read, expectedVersion: 1 })).toBe(2);
    expect(yaml.load(readTextFromPath(target)).held).toEqual(original.held);
  });

  it('refuses malformed occurrence bytes and can save after repair in the same repository', async () => {
    const target = file('20300106');
    ensureDir(path.dirname(target));
    const broken = 'schema: agenda-occurrence/v1\nversion: 1\nid: [unclosed\n';
    writeFile(target, broken);
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.markLaunched(new Date('2030-01-06T20:00:00Z'));
    await expect(repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 1 }))
      .rejects.toMatchObject({ code: 'invalid_document', field: 'series-a/20300106.yml' });
    expect(readTextFromPath(target)).toBe(broken);
    writeFile(target, yaml.dump({ schema: 'agenda-occurrence/v1', version: 1, id: occurrence.id.toString() }));
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 1 })).toBe(2);
  });

  it('a missing file reads as planned', async () => {
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    expect(occurrence).toMatchObject({ status: 'planned', version: 0, isClosed: false });
    expect(await repository.listOpen({ householdId: HOUSEHOLD, seriesId: 'series-a' })).toEqual([]);
    expect(await repository.latestHeld({ householdId: HOUSEHOLD, seriesId: 'series-a' })).toBeNull();
  });

  it('saves to the date file and reads it back at its version', async () => {
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06', 1) });
    occurrence.markLaunched(new Date('2030-01-06T20:00:00Z'));
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 })).toBe(1);
    expect(fileExists(file('20300106-1'))).toBe(true);
    const again = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06', 1) });
    expect(again.version).toBe(1);
    expect(again.launchedAt.toISOString()).toBe('2030-01-06T20:00:00.000Z');
    expect(readTextFromPath(file('20300106-1'))).toMatch(/^schema: agenda-occurrence\/v1\nversion: 1\n/);
  });

  it('a stale expectedVersion is refused and nothing is written', async () => {
    const first = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    const second = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    first.markLaunched(new Date('2030-01-06T20:00:00Z'));
    await repository.save({ householdId: HOUSEHOLD, occurrence: first, expectedVersion: first.version });
    const before = readTextFromPath(file('20300106'));
    second.skip();
    await expect(repository.save({ householdId: HOUSEHOLD, occurrence: second, expectedVersion: second.version }))
      .rejects.toMatchObject({ code: 'stale_version', field: 'series-a/20300106.yml' });
    expect(readTextFromPath(file('20300106'))).toBe(before);
  });

  it('a malformed date file fails strict and is not rewritten (Review Focus 5)', async () => {
    ensureDir(path.dirname(file('20300106')));
    const broken = 'schema: agenda-occurrence/v1\nversion: 2\nid: [unclosed\n';
    writeFile(file('20300106'), broken);
    const where = { code: 'invalid_document', field: 'series-a/20300106.yml' };
    await expect(repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') })).rejects.toMatchObject(where);
    await expect(repository.listOpen({ householdId: HOUSEHOLD, seriesId: 'series-a' })).rejects.toMatchObject(where);
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.markLaunched(new Date('2030-01-06T20:00:00Z'));
    await expect(repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 })).rejects.toMatchObject(where);
    expect(readTextFromPath(file('20300106'))).toBe(broken);
  });

  it('a listing that collects the invalid skips a malformed file and names it', async () => {
    ensureDir(path.dirname(file('20300106')));
    writeFile(file('20300106'), 'schema: agenda-occurrence/v1\nversion: 2\nid: [unclosed\n');
    const later = Occurrence.planned(id('2030-01-13'));
    later.markLaunched(new Date('2030-01-13T20:00:00Z'));
    await repository.save({ householdId: HOUSEHOLD, occurrence: later, expectedVersion: 0 });
    const invalid = [];
    const open = await repository.listOpen({ householdId: HOUSEHOLD, seriesId: 'series-a', invalid });
    expect(open.map((occurrence) => occurrence.id.toString())).toEqual(['series-a/2030-01-13']);
    expect(invalid).toEqual([expect.objectContaining({ occurrenceId: 'series-a/2030-01-06', code: 'invalid_document', field: 'series-a/20300106.yml' })]);
    const closedInvalid = [];
    expect(await repository.listClosed({ householdId: HOUSEHOLD, seriesId: 'series-a', invalid: closedInvalid })).toEqual([]);
    expect(closedInvalid).toHaveLength(1);
  });

  it('a well-formed file that is not an occurrence of its own date also fails', async () => {
    ensureDir(path.dirname(file('20300106')));
    writeFile(file('20300106'), 'schema: agenda-occurrence/v1\nversion: 1\nid: series-a/2030-01-13\nstatus: planned\n');
    await expect(repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') }))
      .rejects.toMatchObject({ code: 'invalid_document', field: 'series-a/20300106.yml' });
    writeFile(file('20300106'), 'schema: agenda-occurrence/v1\nversion: 1\nid: series-a/2030-01-06\nstatus: held\n');
    await expect(repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') }))
      .rejects.toMatchObject({ code: 'invalid_document', field: 'series-a/20300106.yml' });
  });

  it('a date that is still its default is not written (O12)', async () => {
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 })).toBe(0);
    expect(fileExists(file('20300106'))).toBe(false);
  });

  it('a stored date put back to its default is removed when the save asks for it, and only then', async () => {
    const occurrence = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    occurrence.apply({ type: 'setNote', value: 'Bring snacks' });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 })).toBe(1);
    occurrence.apply({ type: 'setNote', value: null });
    // Only when the caller asks (a carried meeting day and its undo): otherwise the default is written.
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 1 })).toBe(2);
    expect(fileExists(file('20300106'))).toBe(true);
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 2, removeDefault: true })).toBe(0);
    expect(fileExists(file('20300106'))).toBe(false);
    expect((await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') })).version).toBe(0);
    await expect(repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 2, removeDefault: true })).rejects.toMatchObject({ code: 'stale_version' });
  });

  it('lists open and closed, finds closed ones by the date they closed on, and the latest held', async () => {
    for (const occurrence of [held('2030-01-06', '2030-01-07'), held('2030-01-13', '2030-01-14')]) {
      await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 });
    }
    // Moved a week later and closed there: its file is named by its own date (S9).
    const moved = Occurrence.planned(id('2030-01-20'));
    moved.move(LocalDate.parse('2030-01-29'));
    moved.close('lapsed', { at: new Date('2030-01-30T03:00:00Z'), on: LocalDate.parse('2030-01-30') });
    await repository.save({ householdId: HOUSEHOLD, occurrence: moved, expectedVersion: 0 });
    const open = Occurrence.planned(id('2030-02-03'));
    open.markLaunched(new Date('2030-02-03T20:00:00Z'));
    await repository.save({ householdId: HOUSEHOLD, occurrence: open, expectedVersion: 0 });
    writeFile(path.join(home, 'agendas', 'series-a', 'notes.txt'), 'not an occurrence');

    const ids = (list) => list.map((occurrence) => occurrence.id.toString());
    expect(ids(await repository.listOpen({ householdId: HOUSEHOLD, seriesId: 'series-a' }))).toEqual(['series-a/2030-02-03']);
    expect(ids(await repository.listClosed({ householdId: HOUSEHOLD, seriesId: 'series-a' }))).toEqual(['series-a/2030-01-06', 'series-a/2030-01-13', 'series-a/2030-01-20']);
    expect(ids(await repository.listClosed({ householdId: HOUSEHOLD, seriesId: 'series-a', heldOn: { from: '2030-01-14', through: '2030-01-31' } }))).toEqual(['series-a/2030-01-13', 'series-a/2030-01-20']);
    expect((await repository.latestHeld({ householdId: HOUSEHOLD, seriesId: 'series-a' })).id.toString()).toBe('series-a/2030-01-13');
    expect((await repository.latestHeld({ householdId: HOUSEHOLD, seriesId: 'series-a', before: '2030-01-13' })).id.toString()).toBe('series-a/2030-01-06');
  });

  it('a closed occurrence that is saved again keeps its file', async () => {
    const occurrence = held('2030-01-06', '2030-01-07');
    await repository.save({ householdId: HOUSEHOLD, occurrence, expectedVersion: 0 });
    const read = await repository.get({ householdId: HOUSEHOLD, occurrenceId: id('2030-01-06') });
    expect(await repository.save({ householdId: HOUSEHOLD, occurrence: read, expectedVersion: read.version })).toBe(2);
    expect(fileExists(file('20300106'))).toBe(true);
  });

  it('refuses a household path that escapes', async () => {
    await expect(repository.get({ householdId: '../x', occurrenceId: id('2030-01-06') })).rejects.toMatchObject({ code: 'invalid_id' });
  });
});
