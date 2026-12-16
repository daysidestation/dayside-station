import { describe, expect, it } from 'vitest';
import { programToSeries } from './programToSeries.mjs';
import { projectProgram } from './seriesToProgram.mjs';
import { validateProgram } from '../programContract.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';
// The golden program's opening rows, named for what they do (their ids are the legacy fixture's): a pick, and a rotation over people.
const [PICK_ROW, PEOPLE_ROW] = goldenProgram().sections[0].rows;

const FROM = '2030-01-13';

/** The series files the program was written to (as the sync writes them). */
function written(program = goldenProgram(), from = FROM) {
  const translated = programToSeries({ series: goldenSeries(), program, from });
  return { series: translated.series, dates: [...translated.occurrences.values()] };
}

const sundays = (date) => new Date(`${date}T12:00:00Z`).getUTCDay() === 0;

function project({ series, dates, base = goldenProgram(), from = FROM, isMeeting = sundays }) {
  return projectProgram({ legacy: goldenSeries(), base, series, dates, from, isMeeting });
}

const clone = (value) => structuredClone(value);

describe('projectProgram: the program as the series files say it', () => {
  it('a series written from the program projects back to that program, byte for byte', () => {
    const { program, diagnostics, calendar } = project(written());
    expect(program).toEqual(goldenProgram());
    expect(JSON.stringify(program)).toBe(JSON.stringify(goldenProgram()));
    expect(diagnostics).toEqual([]);
    expect(calendar).toEqual(goldenSeries().calendar);
  });

  it('round-trips with no `from` too (every date from the files)', () => {
    const { program } = project({ ...written(goldenProgram(), null), from: null });
    expect(program).toEqual(goldenProgram());
  });

  it('a retitled item changes only that row\'s title; a new item is a row in its section', () => {
    const { series, dates } = written();
    const next = clone(series);
    next.items.find((item) => item.id === 'game').title = 'Board game';
    next.items.push({ id: 'story', title: 'Story', target: 'book:1', rule: { kind: 'repeat' }, availability: { span: { from: '2030-01-20' } }, audience: {}, defaults: { schemaVersion: 0, item: {}, perParticipant: {} } });
    next.sections[1].items.splice(1, 0, 'story');
    const { program } = project({ series: next, dates });
    const expected = goldenProgram();
    expected.rows['row-game'].title = 'Board game';
    expect(program.rows['row-game']).toEqual(expected.rows['row-game']);
    expect(program.rows.story).toEqual({ title: 'Story', item: { input: 'book:1' }, rule: { kind: 'repeat' }, span: { from: '2030-01-20', until: null } });
    expect(program.sections[1].rows).toEqual(['row-lesson', 'story', 'row-game', 'row-song', 'row-extra', 'row-clip', 'row-series']);
  });

  it('a removed item leaves the program; a moved one moves; a renamed section is renamed', () => {
    const { series, dates } = written();
    const next = clone(series);
    const removed = next.items.findIndex((item) => item.id === 'clip');
    next.items.splice(removed, 1);
    next.sections[1].items = next.sections[1].items.filter((id) => id !== 'clip');
    next.sections[0].items.push('song');
    next.sections[1].items = next.sections[1].items.filter((id) => id !== 'song');
    next.sections[0].title = 'Start';
    const { program } = project({ series: next, dates });
    expect(program.rows['row-clip']).toBeUndefined();
    expect(program.sections[0]).toEqual({ uid: 'opening', title: 'Start', rows: [PICK_ROW, PEOPLE_ROW, 'row-review', 'row-song'] });
  });

  it('a date\'s skip, move, note, picks and presence come from its file; past dates keep the base\'s', () => {
    const { series, dates } = written();
    const byDate = new Map(dates.map((date) => [date.id.split('/')[1], clone(date)]));
    byDate.get('2030-01-27').status = 'planned';
    byDate.set('2030-02-10', { id: 'series-a/2030-02-10', origin: 'recurring', status: 'skipped', note: 'Away', presence: { added: ['guest:guest-2'], away: ['user:parent-1'] }, itemChanges: { song: { selection: { value: 'song:3', mode: 'once' } } } });
    const base = goldenProgram();
    base.rows[PICK_ROW].cells['2029-12-30'] = { input: 'pick:0' };
    const { program } = project({ series, dates: [...byDate.values()], base });
    expect(program.occurrences).toEqual({ '2030-02-03': { held_on: '2030-02-04', note: 'Monday this week' }, '2030-02-10': { skipped: true, note: 'Away' } });
    expect(program.rows['row-song'].cells['2030-02-10']).toEqual({ input: 'song:3', once: true });
    expect(program.rows[PICK_ROW].cells['2029-12-30']).toEqual({ input: 'pick:0' });
    expect(program.people.find((entry) => entry.person.id === 'parent-1').away).toEqual(['2030-02-10']);
    expect(program.people.at(-1)).toEqual({ id: 'guest-guest-2', person: { kind: 'guest', id: 'guest-2' }, on: ['2030-02-10'] });
  });

  it('a later meeting-day rule is the program\'s meeting day from its since', () => {
    const { series, dates } = written();
    const next = clone(series);
    next.recurrence.rules.push({ frequency: 'weekly', day: 'wednesday', since: '2030-02-06' });
    const { program, calendar } = project({ series: next, dates });
    expect(program.meeting_day).toEqual({ day: 'wednesday', since: '2030-02-06' });
    expect(calendar).toMatchObject({ meeting_day: 'wednesday', since: '2030-02-06' });
  });

  it('an explicit audience names the people entries; changed defaults are reported, the settings kept', () => {
    const { series, dates } = written();
    const next = clone(series);
    const game = next.items.find((item) => item.id === 'game');
    game.audience = { only: ['user:child-2'] };
    game.defaults = { ...game.defaults, item: { rounds: 3 } };
    const { program, diagnostics } = project({ series: next, dates });
    expect(program.rows['row-game'].setup.participants).toEqual({ mode: 'explicit', ids: ['user-child-2'] });
    expect(program.rows['row-game'].setup.consumer).toEqual({ id: 'item-type-a', version: 1 });
    expect(diagnostics).toEqual([{ code: 'defaults_not_projected', rowId: 'row-game', itemId: 'game' }]);
  });

  it('an item on no date (`{on: []}`) projects to a valid row with no dates (`on: []`)', () => {
    const { series, dates } = written();
    const next = clone(series);
    next.items.find((item) => item.id === 'clip').availability = { on: [] };
    const { program } = project({ series: next, dates });
    expect(program.rows['row-clip'].on).toEqual([]);
    expect(program.rows['row-clip'].span).toBeUndefined();
    expect(validateProgram(program).valid).toBe(true);
  });

  it('an item with no availability (on every date) projects to a span from the first open date, never to no dates', () => {
    const { series, dates } = written();
    const next = clone(series);
    next.items.find((item) => item.id === 'clip').availability = {};
    const { program, diagnostics } = project({ series: next, dates });
    expect(program.rows['row-clip'].on).toBeUndefined();
    expect(program.rows['row-clip'].span).toEqual({ from: FROM, until: null });
    expect(validateProgram(program).valid).toBe(true);
    expect(diagnostics.filter((entry) => entry.code === 'availability_not_projected')).toEqual([]);
  });

  it('an item on every date with nowhere to start (no held history, no open date files, no base row start) is reported and shown with no dates', () => {
    const base = goldenProgram();
    for (const row of Object.values(base.rows)) {
      delete row.span;
      delete row.off;
      delete row.off_from;
      row.on = [];
    }
    const { series } = written(base, null);
    const next = clone(series);
    next.items.push({ id: 'always', title: 'Always', target: 'video:9', action: 'Play', rule: { kind: 'repeat' }, availability: {} });
    next.sections[0].items.push('always');
    const { program, diagnostics } = project({ series: next, dates: [], base, from: null });
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'availability_not_projected', itemId: 'always' }));
    expect(program.rows.always).toMatchObject({ on: [] });
    expect(program.rows.always.span).toBeUndefined();
    // Given somewhere to start, the same item is a span from there.
    expect(project({ series: next, dates: [], base, from: '2030-01-13' }).program.rows.always.span).toEqual({ from: '2030-01-13', until: null });
  });

  it('a base row with `on: []` round-trips', () => {
    const base = goldenProgram();
    base.rows['row-clip'].on = [];
    const { program } = project({ ...written(base), base });
    expect(JSON.stringify(program)).toBe(JSON.stringify(base));
  });

  it('empty cells and facts on dates that are not meetings keep the base\'s', () => {
    const base = goldenProgram();
    base.rows[PICK_ROW].cells = { ...base.rows[PICK_ROW].cells, '2030-01-22': { input: 'pick:3' }, '2030-01-27': { input: '' } };
    base.occurrences = { '2030-01-23': { note: 'Tuesday' }, ...base.occurrences };
    base.people[2].away = ['2030-01-20', '2030-01-22'];
    const { program } = project({ ...written(base), base });
    expect(JSON.stringify(program)).toBe(JSON.stringify(base));
  });

  it('a person\'s dates keep the base\'s order when they are the same dates', () => {
    const base = goldenProgram();
    base.people[1].on = ['2030-01-27', '2030-01-13'];
    const { program } = project({ ...written(base), base });
    expect(program.people[1].on).toEqual(['2030-01-27', '2030-01-13']);
  });

  it('a reorder of the standing people reorders their entries, the others keep their places', () => {
    const { series, dates } = written();
    const next = clone(series);
    next.standing = [...next.standing].reverse();
    const { program } = project({ series: next, dates });
    const standingIds = program.people.filter((entry) => !entry.on).map((entry) => entry.id);
    expect(standingIds).toEqual(['user-child-2', 'user-child-1', 'user-parent-1']);
    expect(program.people[1].id).toBe('guest-guest-1');
  });

  it('rule_not_projected only when a middle rule still holds open dates, once per rule', () => {
    const { series, dates } = written();
    const rules = (extra) => { const next = clone(series); next.recurrence.rules.push(...extra); return project({ series: next, dates }).diagnostics.filter((entry) => entry.code === 'rule_not_projected'); };
    // A middle rule whose dates are all held (before `from`), or one superseded before it began: nothing lost.
    expect(rules([{ frequency: 'weekly', day: 'monday', since: '2030-01-01' }, { frequency: 'weekly', day: 'tuesday', since: '2030-01-08' }])).toEqual([]);
    expect(rules([{ frequency: 'weekly', day: 'monday', since: '2030-02-10' }, { frequency: 'weekly', day: 'tuesday', since: '2030-02-10' }])).toEqual([]);
    // A middle rule in force on open dates is lost: one diagnostic naming it.
    expect(rules([{ frequency: 'weekly', day: 'monday', since: '2030-01-20' }, { frequency: 'weekly', day: 'tuesday', since: '2030-02-10' }]))
      .toEqual([{ code: 'rule_not_projected', day: 'monday', since: '2030-01-20' }]);
  });
});

