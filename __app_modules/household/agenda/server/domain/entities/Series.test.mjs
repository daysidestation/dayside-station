import { describe, expect, it } from 'vitest';
import { Series } from './Series.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { UNSET } from '../value-objects/ParameterSet.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
const OTHER_DAY = WEEKDAYS[LocalDate.parse('2030-01-08').weekdayIndex()];
const ctx = { opId: 'op-1', today: LocalDate.parse('2030-01-02') };
const code = (value) => expect.objectContaining({ name: 'ValidationError', code: value });

function seriesPlain(overrides = {}) {
  return {
    id: 'series-a',
    title: 'Series A',
    status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] },
    sections: [{ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] }, { id: 'closing', title: 'Closing', items: ['item-c'] }],
    items: [
      { id: 'item-a', title: 'Item A', target: 'song:1', rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] } },
      { id: 'item-b', title: 'Item B', target: 'game:1', itemType: 'item-type-a', defaults: { itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 3 } } },
      { id: 'item-c', title: 'Item C', target: 'song:9' },
    ],
    standing: ['user:parent-1', 'user:child-1'],
    ...overrides,
  };
}

function roundTrip(series, command) {
  const before = JSON.stringify(series.toPlain());
  const { inverse } = series.apply(command, ctx);
  series.apply(inverse, ctx);
  expect(JSON.stringify(series.toPlain())).toBe(before);
}

describe('Series', () => {
  it('round-trips its plain form', () => {
    const series = Series.fromPlain(seriesPlain(), { version: 4 });
    expect(series.version).toBe(4);
    expect(Series.fromPlain(series.toPlain()).toPlain()).toEqual(series.toPlain());
  });

  it('refuses an item in no section, or a section naming a missing item', () => {
    expect(() => Series.fromPlain(seriesPlain({ sections: [{ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] }] }))).toThrow(code('invalid_series'));
    expect(() => Series.fromPlain(seriesPlain({ items: [] }))).toThrow(code('invalid_series'));
  });

  it('a series with no recurrence is a one-off meeting series (O7)', () => {
    const series = Series.fromPlain(seriesPlain({ recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [] }, sections: [], items: [] }));
    expect(series.recurrence.hasRules).toBe(false);
  });

  it('item commands mint series-scope slugs and undo', () => {
    const series = Series.fromPlain(seriesPlain());
    const added = series.apply({ type: 'addItem', item: { title: 'Item A', target: 'song:5' }, placement: { section: 'opening', after: 'item-a' } }, ctx);
    expect(added.result.itemId).toBe('item-a-2');
    expect(series.sections[0].items.map(String)).toEqual(['item-a', 'item-a-2', 'item-b']);
    series.apply(added.inverse, ctx);
    roundTrip(series, { type: 'addItem', item: { title: 'Quiz' }, placement: { section: 'closing', after: 'start' } });
    roundTrip(series, { type: 'removeItem', itemId: 'item-b' });
    roundTrip(series, { type: 'changeItem', itemId: 'item-a', change: { title: 'Renamed', target: 'song:7' } });
    roundTrip(series, { type: 'moveItem', itemId: 'item-a', placement: { section: 'closing' } });
    roundTrip(series, { type: 'setDefaults', itemId: 'item-b', parameters: { item: { rounds: UNSET, level: 2 } } });
    roundTrip(series, { type: 'renameItem', itemId: 'item-a', slug: 'item-z' });
  });

  it('a retitled item keeps its id; a renamed one leaves an alias', () => {
    const series = Series.fromPlain(seriesPlain());
    series.apply({ type: 'changeItem', itemId: 'item-a', change: { title: 'Something else' } }, ctx);
    expect(series.item('item-a').title).toBe('Something else');
    series.apply({ type: 'renameItem', itemId: 'item-a', slug: 'item-z' }, ctx);
    expect(series.itemAliases).toEqual({ 'item-a': 'item-z' });
    expect(series.canonicalItemId('item-a')).toBe('item-z');
    expect(series.item('item-a')).toBe(null);
    const minted = series.apply({ type: 'addItem', item: { title: 'Item A' }, placement: { section: 'opening' } }, ctx);
    expect(minted.result.itemId).toBe('item-a-2');
  });

  it('defaults merge key by key; unset removes a key', () => {
    const series = Series.fromPlain(seriesPlain());
    series.apply({ type: 'setDefaults', itemId: 'item-b', parameters: { item: { level: 2 } } }, ctx);
    series.apply({ type: 'setDefaults', itemId: 'item-b', parameters: { item: { rounds: UNSET } } }, ctx);
    expect(series.item('item-b').defaults.toPlain()).toEqual({ itemType: 'item-type-a', schemaVersion: 1, item: { level: 2 }, perParticipant: {} });
  });

  it('section and standing commands undo', () => {
    const series = Series.fromPlain(seriesPlain());
    roundTrip(series, { type: 'addSection', section: { title: 'Middle' }, index: 1 });
    roundTrip(series, { type: 'renameSection', sectionId: 'opening', title: 'Start' });
    roundTrip(series, { type: 'addStanding', ref: 'guest:guest-1' });
    roundTrip(series, { type: 'removeStanding', ref: 'user:parent-1' });
    expect(() => series.apply({ type: 'removeSection', sectionId: 'opening' }, ctx)).toThrow(code('section_not_empty'));
    const added = series.apply({ type: 'addSection', section: { title: 'Middle' } }, ctx);
    roundTrip(series, { type: 'removeSection', sectionId: added.result.sectionId });
  });

  it('changeRecurrence appends a rule from a future date; one from today or before is refused', () => {
    const series = Series.fromPlain(seriesPlain());
    expect(() => series.apply({ type: 'changeRecurrence', rule: { frequency: 'weekly', day: OTHER_DAY }, since: '2030-01-02' }, ctx)).toThrow(code('recurrence_since_not_future'));
    const { inverse } = series.apply({ type: 'changeRecurrence', rule: { frequency: 'weekly', day: OTHER_DAY }, since: '2030-01-07' }, ctx);
    expect(series.recurrence.toPlain().rules).toEqual([{ frequency: 'weekly', day: DAY }, { frequency: 'weekly', day: OTHER_DAY, since: '2030-01-07' }]);
    series.apply(inverse, ctx);
    expect(series.recurrence.rules).toHaveLength(1);
  });

  it('refuses an unknown command', () => {
    expect(() => Series.fromPlain(seriesPlain()).apply({ type: 'explode' }, ctx)).toThrow(code('invalid_command'));
  });

  it('keeps list-wide play options (the old program metadata) as they are, and refuses anything but scalars', () => {
    const options = { resume: false, seconds: 0, fixed_order: true };
    const series = Series.fromPlain(seriesPlain({ options }));
    expect(series.options).toEqual(options);
    expect(series.toPlain().options).toEqual(options);
    expect(Series.fromPlain(seriesPlain()).toPlain()).not.toHaveProperty('options');
    expect(Series.fromPlain(seriesPlain()).options).toEqual({});
    expect(() => Series.fromPlain(seriesPlain({ options: { nested: { a: 1 } } }))).toThrow(code('invalid_series'));
    expect(() => Series.fromPlain(seriesPlain({ options: ['resume'] }))).toThrow(code('invalid_series'));
  });
});
