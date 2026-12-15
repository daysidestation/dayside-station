import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { PersonReferences } from './PersonReferences.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

const guest = (id) => ({ kind: 'guest', id });
const span = { from: '2025-12-31', until: null };
const program = (people) => ({
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'midweek', revision: 0, people,
  sections: [{ uid: 'main', rows: ['a'] }],
  rows: { a: { title: 'Song', item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span } },
  occurrences: {},
});

let dir;
let store;
let references;
const file = (seriesId, name, document) => {
  const target = path.join(dir, 'agendas', 'series', seriesId, name);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, yaml.dump(document));
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-refs-'));
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  references = new PersonReferences({ store });
  file('midweek', 'series.yml', {
    schema: 'agenda-series/v2', household_id: 'home', series_id: 'midweek', revision: 0, title: 'Midweek',
    status: 'active', calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'wednesday', rollover: '03:00' },
  });
  await store.writeProgram({
    householdId: 'home', seriesId: 'midweek', document: program([{ id: 'p1', person: guest('visitor'), name: 'V' }]),
  });
  file('weekly', 'series.yml', {
    schema: 'agenda-series/v1', series_id: 'weekly', household_id: 'home', status: 'active',
    defaults: { participants: [{ id: 'r1', person: guest('template-only') }] },
  });
  file('weekly', 'plans/ap_1.yml', { schema: 'agenda-plan/v1', state: 'published', participants: [{ id: 'r', person: guest('on-list') }] });
  file('weekly', 'plans/ap_2.yml', { schema: 'agenda-plan/v1', state: 'archived', participants: [{ id: 'r', person: guest('old') }] });
  file('midweek', 'plans/occ-2026-01-07.yml', { schema: 'agenda-plan/v2', status: 'held', participants: [{ id: 'r', person: guest('held') }] });
  file('midweek', 'plans/occ-2026-01-14.yml', { schema: 'agenda-plan/v2', status: 'open', participants: [{ id: 'r', person: guest('next') }] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const find = (id) => references.find({ householdId: 'home', person: guest(id) });

describe('person references', () => {
  it('finds a person in a program, a weekly template and an open list', async () => {
    expect(await find('visitor')).toEqual([{ seriesId: 'midweek', where: 'program' }]);
    expect(await find('template-only')).toEqual([{ seriesId: 'weekly', where: 'template' }]);
    expect(await find('on-list')).toEqual([{ seriesId: 'weekly', where: 'list', planId: 'ap_1' }]);
    expect(await find('next')).toEqual([{ seriesId: 'midweek', where: 'list', planId: writtenPlanId('2026-01-14') }]);
  });

  it('does not count held or archived lists, or a user with the same id', async () => {
    expect(await find('held')).toEqual([]);
    expect(await find('old')).toEqual([]);
    expect(await references.find({ householdId: 'home', person: { kind: 'user', id: 'visitor' } })).toEqual([]);
  });
});
