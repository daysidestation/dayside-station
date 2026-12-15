import { describe, it, expect } from 'vitest';
import { validateProgram, validateSeriesV2, validateWrittenPlan } from './programContract.mjs';
import { validateAnyPlan, validateAnySeries } from './contracts.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

const program = () => ({
  schema: 'agenda-program/v1',
  household_id: 'h',
  series_id: 's',
  revision: 0,
  people: [{ id: 'p1', person: { kind: 'user', id: 'person-1' } }],
  sections: [{ uid: 'main', rows: ['row-a'] }],
  rows: {
    'row-a': {
      title: 'A',
      item: { input: 'src:item/1' },
      rule: { kind: 'repeat' },
      span: { from: '2026-01-04', until: null },
    },
  },
  occurrences: {},
});

const series = () => ({
  schema: 'agenda-series/v2',
  household_id: 'h',
  series_id: 's',
  revision: 0,
  title: 'T',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' },
});

const writtenPlan = () => ({
  schema: 'agenda-plan/v2',
  plan_id: writtenPlanId('2026-01-04'),
  series_id: 's',
  household_id: 'h',
  meeting_on: '2026-01-04',
  revision: 1,
  status: 'open',
  written_from: { program_revision: 3, digest: 'sha256:x' },
  title: 'T',
  participants: [],
  list: { title: 'T', sections: [{ uid: 'main', items: [] }] },
  activity_settings: {},
});

const setup = (action = 'open') => ({
  schema: 'agenda-activity-setup/v1',
  action,
  participants: { mode: 'plan' },
  consumer: { id: 'game', version: 1 },
  settings: {},
});

describe('validateProgram', () => {
  it('accepts a minimal program', () => expect(validateProgram(program()).valid).toBe(true));
  it('rejects a section row with no definition', () => {
    const doc = program();
    doc.sections[0].rows.push('ghost');
    expect(validateProgram(doc).errors[0].field).toBe('sections.0.rows.1');
  });
  it('rejects a row defined but placed in no section', () => {
    const doc = program();
    doc.rows['row-b'] = { ...doc.rows['row-a'] };
    expect(validateProgram(doc).valid).toBe(false);
  });
  it('rejects a row placed in two sections', () => {
    const doc = program();
    doc.sections.push({ uid: 'other', rows: ['row-a'] });
    expect(validateProgram(doc).valid).toBe(false);
  });
  it('rejects an unknown rule kind and a malformed date key', () => {
    const doc = program();
    doc.rows['row-a'].rule = { kind: 'magic' };
    expect(validateProgram(doc).valid).toBe(false);
    const other = program();
    other.rows['row-a'].cells = { 'next week': { input: 'x' } };
    expect(validateProgram(other).valid).toBe(false);
  });
  it('requires rotate to have values or over+value', () => {
    const doc = program();
    doc.rows['row-a'].rule = { kind: 'rotate' };
    expect(validateProgram(doc).valid).toBe(false);
    doc.rows['row-a'].rule = { kind: 'rotate', over: 'people', value: 'app:x/{person.id}' };
    expect(validateProgram(doc).valid).toBe(true);
    doc.rows['row-a'].rule = { kind: 'rotate', values: ['x:1', 'x:2'] };
    expect(validateProgram(doc).valid).toBe(true);
  });
  it('requires next to name what it walks, and pick a known when_empty', () => {
    const doc = program();
    doc.rows['row-a'].rule = { kind: 'next' };
    expect(validateProgram(doc).valid).toBe(false);
    doc.rows['row-a'].rule = { kind: 'next', within: 'src:container' };
    expect(validateProgram(doc).valid).toBe(true);
    doc.rows['row-a'].rule = { kind: 'pick', when_empty: 'later' };
    expect(validateProgram(doc).valid).toBe(false);
    doc.rows['row-a'].rule = { kind: 'pick', when_empty: 'off', recent: 3 };
    expect(validateProgram(doc).valid).toBe(true);
  });
  it('accepts a one-date row with no span, and refuses a row with neither', () => {
    const doc = program();
    doc.rows['row-a'] = { title: 'A', item: {}, rule: { kind: 'repeat' }, on: ['2026-01-11'] };
    expect(validateProgram(doc).valid).toBe(true);
    delete doc.rows['row-a'].on;
    expect(validateProgram(doc).valid).toBe(false);
  });
  it('accepts presence lists, cells with list-item fields and occurrence entries', () => {
    const doc = program();
    Object.assign(doc.rows['row-a'], {
      off_from: '2026-02-01',
      off: ['2026-01-11'],
      on: ['2026-02-08'],
      cells: { '2026-01-18': { input: 'src:item/2', action: 'Open', once: true } },
      setup: setup(),
    });
    doc.occurrences = { '2026-01-25': { skipped: true }, '2026-02-01': { held_on: '2026-02-02', note: 'Later' } };
    expect(validateProgram(doc)).toEqual({ valid: true, errors: [] });
  });
  it('rejects a cell that names a uid, and a bad occurrence entry', () => {
    const doc = program();
    doc.rows['row-a'].cells = { '2026-01-18': { uid: 'x' } };
    expect(validateProgram(doc).valid).toBe(false);
    const other = program();
    other.occurrences = { '2026-01-25': { skipped: 'yes' } };
    expect(validateProgram(other).valid).toBe(false);
  });
  it('rejects duplicate people and a person with no identity', () => {
    const doc = program();
    doc.people.push({ id: 'p1', person: { kind: 'user', id: 'person-2' } });
    expect(validateProgram(doc).valid).toBe(false);
    const other = program();
    other.people.push({ id: 'p2' });
    expect(validateProgram(other).valid).toBe(false);
    const anonymous = program();
    anonymous.people.push({ id: 'p2', anonymous: true, name: 'Guest' });
    expect(validateProgram(anonymous).valid).toBe(true);
  });
  it('accepts away dates for someone always here only', () => {
    const doc = program();
    doc.people[0].away = ['2026-01-11'];
    expect(validateProgram(doc).valid).toBe(true);
    const guest = program();
    guest.people.push({ id: 'g', person: { kind: 'guest', id: 'v' }, on: ['2026-01-11'], away: ['2026-01-18'] });
    expect(validateProgram(guest).valid).toBe(false);
    const badDate = program();
    badDate.people[0].away = ['soon'];
    expect(validateProgram(badDate).valid).toBe(false);
  });
  it('accepts list metadata as an object only', () => {
    expect(validateProgram({ ...program(), metadata: { fixed_order: true } }).valid).toBe(true);
    expect(validateProgram({ ...program(), metadata: 'x' }).valid).toBe(false);
  });
  it('rejects unknown fields', () => {
    const doc = program();
    doc.defaults = {};
    expect(validateProgram(doc).valid).toBe(false);
  });
});

describe('validateSeriesV2', () => {
  it('accepts any weekday and requires a rollover time', () => {
    const doc = series();
    expect(validateSeriesV2(doc).valid).toBe(true);
    doc.calendar.meeting_day = 'someday';
    expect(validateSeriesV2(doc).valid).toBe(false);
    const noRollover = series();
    delete noRollover.calendar.rollover;
    expect(validateSeriesV2(noRollover).valid).toBe(false);
    const badRollover = series();
    badRollover.calendar.rollover = '25:00';
    expect(validateSeriesV2(badRollover).valid).toBe(false);
  });
  it('has no defaults', () => {
    expect(validateSeriesV2({ ...series(), defaults: {} }).valid).toBe(false);
  });
});

describe('validateWrittenPlan', () => {
  it('requires meeting_on and status, and has no state', () => {
    const plan = writtenPlan();
    expect(validateWrittenPlan(plan).valid).toBe(true);
    expect(validateWrittenPlan({ ...plan, state: 'published' }).valid).toBe(false);
    expect(validateWrittenPlan({ ...plan, status: 'draft' }).valid).toBe(false);
    const noDate = writtenPlan();
    delete noDate.meeting_on;
    expect(validateWrittenPlan(noDate).valid).toBe(false);
  });
  it('binds activity settings to an item with the same action, in either encoding', () => {
    const plan = writtenPlan();
    plan.list.sections[0].items = [
      { uid: 'row-a', title: 'A', input: 'app:game', action: 'Open', active: true },
      { uid: 'row-b', title: 'B', open: 'app:other', active: true },
    ];
    plan.activity_settings = { 'row-a': setup('open'), 'row-b': setup('open') };
    expect(validateWrittenPlan(plan).valid).toBe(true);
    plan.activity_settings['row-a'] = setup('play');
    expect(validateWrittenPlan(plan).valid).toBe(false);
  });
  it('refuses settings for an item that is not in the list, and duplicate uids', () => {
    const plan = writtenPlan();
    plan.activity_settings = { ghost: setup() };
    expect(validateWrittenPlan(plan).valid).toBe(false);
    const duplicate = writtenPlan();
    duplicate.list.sections[0].items = [{ uid: 'row-a', title: 'A' }, { uid: 'row-a', title: 'B' }];
    expect(validateWrittenPlan(duplicate).valid).toBe(false);
  });
  it('requires a display for each participant', () => {
    const plan = writtenPlan();
    const display = { name: 'One', avatar: null };
    plan.participants = [{ id: 'p1', person: { kind: 'user', id: 'person-1' }, display }];
    expect(validateWrittenPlan(plan).valid).toBe(true);
    delete plan.participants[0].display;
    expect(validateWrittenPlan(plan).valid).toBe(false);
  });
});

describe('schema dispatch', () => {
  it('routes a written plan to the v2 validator and an unknown schema to a refusal', () => {
    expect(validateAnyPlan(writtenPlan()).valid).toBe(true);
    expect(validateAnyPlan({ ...writtenPlan(), schema: 'agenda-plan/v9' }).valid).toBe(false);
  });
  it('routes a v2 series to the v2 validator', () => {
    expect(validateAnySeries(series()).valid).toBe(true);
    expect(validateAnySeries({ ...series(), schema: 'agenda-series/v1' }).valid).toBe(false);
  });
});
