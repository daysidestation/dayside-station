import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PersonReferences } from './PersonReferences.mjs';
import { createSeriesRuntime, seriesPlain, writeOccurrenceFile, writeSeriesFile } from '../testing/seriesRuntime.mjs';

const guest = (id) => ({ kind: 'guest', id });
const span = { from: '2030-01-06' };
const items = [{ id: 'a', title: 'Song', rule: { kind: 'pick', when_empty: 'hold' }, availability: { span } }];
const sections = [{ id: 'main', title: '', items: ['a'] }];

let dir;
let references;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-refs-'));
  const runtime = createSeriesRuntime({ dir, clock: () => new Date('2030-01-08T12:00:00Z') });
  references = new PersonReferences({ store: runtime.store });
  // Meets on Sundays: 2030-01-06 is held and closed, 2030-01-13 is open.
  writeSeriesFile(dir, seriesPlain({ id: 'series-a', sections, items, standing: ['guest:standing'] }));
  writeSeriesFile(dir, seriesPlain({ id: 'series-b', sections, items, standing: [] }));
  writeOccurrenceFile(dir, {
    schema: 'agenda-occurrence/v1', version: 1, id: 'series-a/2030-01-06', origin: 'recurring', status: 'held',
    presence: { added: ['guest:held'] }, launchedAt: '2030-01-06T19:00:00.000Z',
    closed: { at: '2030-01-07T03:00:00.000Z', on: '2030-01-07' },
    held: { heldAt: '2030-01-07T03:00:00.000Z', heldOn: '2030-01-07', items: [], participants: [{ ref: 'guest:held', display: null }], played: {} },
  });
  writeOccurrenceFile(dir, {
    schema: 'agenda-occurrence/v1', version: 1, id: 'series-b/2030-01-13', origin: 'recurring', status: 'planned',
    presence: { added: ['guest:next'] },
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const find = (id) => references.find({ householdId: 'home', person: guest(id) });

describe('person references', () => {
  it('finds a person the series always has, and one added to an open date', async () => {
    expect(await find('standing')).toEqual([{ seriesId: 'series-a', where: 'program' }]);
    expect(await find('next')).toEqual([{ seriesId: 'series-b', where: 'program' }]);
  });

  it('does not count a held, closed date, or a user with the same id', async () => {
    expect(await find('held')).toEqual([]);
    expect(await references.find({ householdId: 'home', person: { kind: 'user', id: 'standing' } })).toEqual([]);
  });
});
