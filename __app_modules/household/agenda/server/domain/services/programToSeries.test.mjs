import { describe, expect, it } from 'vitest';
import { programToSeries, mergeProgramFacts } from './programToSeries.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';

describe('programToSeries keeps the slugs a stored series already gave', () => {
  it('a renamed row keeps its slug, and a new row never takes a kept one', () => {
    const first = programToSeries({ series: goldenSeries(), program: goldenProgram() });
    const keep = first.aliases;
    const program = goldenProgram();
    program.rows['row-game'].title = 'Something else';
    program.rows['row-new'] = { title: 'Game', item: {}, rule: { kind: 'repeat' }, span: { from: '2029-12-01', until: null } };
    program.sections[0].rows.push('row-new');
    const again = programToSeries({ series: goldenSeries(), program, keep });
    expect(again.aliases['row-game']).toBe('game');
    expect(again.aliases['row-new']).not.toBe('game');
    expect(again.series.items.find((item) => item.id === 'game').title).toBe('Something else');
  });
});

describe('mergeProgramFacts', () => {
  const stored = {
    id: 'series-a/2030-01-13', origin: 'recurring', status: 'planned', displayStart: '18:30', title: 'Special',
    note: 'old', presence: { away: ['user:child-1'] },
    itemChanges: { song: { selection: { value: 'song:1', mode: 'once' } }, clip: { hidden: true } },
    oneOffItems: [{ id: 'once-visitor', title: 'Visitor', placement: { section: 'main' } }],
    launchedAt: '2030-01-13T20:00:00.000Z',
  };
  it('takes what the program owns and keeps what only the date has', () => {
    const merged = mergeProgramFacts(stored, { id: 'series-a/2030-01-13', origin: 'recurring', status: 'skipped', note: 'new', itemChanges: { song: { selection: { value: 'song:2', mode: 'carry' } } } });
    expect(merged).toEqual({
      id: 'series-a/2030-01-13', origin: 'recurring', status: 'skipped', displayStart: '18:30', title: 'Special', note: 'new',
      itemChanges: { song: { selection: { value: 'song:2', mode: 'carry' } }, clip: { hidden: true } },
      oneOffItems: stored.oneOffItems, launchedAt: stored.launchedAt,
    });
  });
  it('a date the program has nothing for loses only the program\'s facts', () => {
    const merged = mergeProgramFacts(stored, null);
    expect(merged).toEqual({
      id: 'series-a/2030-01-13', origin: 'recurring', status: 'planned', displayStart: '18:30', title: 'Special',
      itemChanges: { clip: { hidden: true } }, oneOffItems: stored.oneOffItems, launchedAt: stored.launchedAt,
    });
  });
  it('an item change keeps its other fields when the program\'s selection goes', () => {
    const merged = mergeProgramFacts({ id: 'a/2030-01-13', origin: 'recurring', status: 'planned', itemChanges: { song: { selection: { value: 'x:1', mode: 'once' }, hidden: true } } }, null);
    expect(merged.itemChanges).toEqual({ song: { hidden: true } });
  });
});

describe('programToSeries and rows with no dates', () => {
  it('a row unticked on every date (`on: []`, as the series planner writes it) is an item with no dates, not a row never listed', () => {
    const program = goldenProgram();
    program.rows['row-unticked'] = { title: 'Unticked', item: { input: 'video:2', action: 'Play' }, rule: { kind: 'repeat' }, on: [] };
    program.sections[0].rows.push('row-unticked');
    const translated = programToSeries({ series: goldenSeries(), program, from: '2030-01-06' });
    expect(translated.diagnostics.filter((entry) => entry.code === 'row_never_listed')).toEqual([]);
    const item = translated.series.items.find((entry) => entry.title === 'Unticked');
    expect(item).toMatchObject({ target: 'video:2' });
    expect(item.availability).toEqual({ on: [] });
    // A row with no dates key at all (never listed) is still left out.
    delete program.rows['row-unticked'].on;
    expect(programToSeries({ series: goldenSeries(), program, from: '2030-01-06' }).diagnostics.map((entry) => entry.code)).toContain('row_never_listed');
  });
});
