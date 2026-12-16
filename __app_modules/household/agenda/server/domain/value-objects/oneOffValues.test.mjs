import { describe, expect, it } from 'vitest';
import { ItemId } from './ItemId.mjs';
import { SelectionRule } from './SelectionRule.mjs';
import { Availability } from './Availability.mjs';
import { Section } from './Section.mjs';
import { Placement } from './Placement.mjs';
import { Selection } from './Selection.mjs';
import { Recurrence } from './Recurrence.mjs';
import { LocalDate } from './LocalDate.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const code = (value) => expect.objectContaining({ name: 'ValidationError', code: value });
const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
const OTHER_DAY = WEEKDAYS[LocalDate.parse('2030-01-08').weekdayIndex()];

describe('ItemId.mint', () => {
  it('mints a slug from the title, suffixed when taken', () => {
    expect(ItemId.mint('occurrence', 'A Quiz!', new Set()).toString()).toBe('once-a-quiz');
    expect(ItemId.mint('occurrence', 'A Quiz!', new Set(['once-a-quiz'])).toString()).toBe('once-a-quiz-2');
    expect(ItemId.mint('series', 'A Quiz', new Set(['a-quiz', 'a-quiz-2'])).toString()).toBe('a-quiz-3');
  });

  it('a title with no letters still gets an id, and a series slug never takes the reserved prefix', () => {
    expect(ItemId.mint('series', '!!!', new Set()).toString()).toBe('item');
    expect(ItemId.mint('series', 'Once more', new Set()).toString()).toBe('item-once-more');
  });
});

describe('SelectionRule', () => {
  it('reads each kind and writes it back', () => {
    for (const plain of [
      { kind: 'repeat' },
      { kind: 'rotate', values: ['song:1', 'song:2'] },
      { kind: 'rotate', over: 'people', value: 'turn:{person.id}' },
      { kind: 'next', within: 'container:1' },
      { kind: 'pick', when_empty: 'off', recent: 3 },
    ]) {
      expect(SelectionRule.from(plain).toPlain()).toEqual(plain);
    }
    expect(SelectionRule.from(undefined).kind).toBe('repeat');
  });

  it('refuses an unknown kind or a rule missing what it walks', () => {
    expect(() => SelectionRule.from({ kind: 'shuffle' })).toThrow(code('invalid_selection_rule'));
    expect(() => SelectionRule.from({ kind: 'rotate' })).toThrow(code('invalid_selection_rule'));
    expect(() => SelectionRule.from({ kind: 'next' })).toThrow(code('invalid_selection_rule'));
    expect(() => SelectionRule.from({ kind: 'pick', when_empty: 'maybe' })).toThrow(code('invalid_selection_rule'));
    expect(() => SelectionRule.from({ kind: 'pick', when_empty: 'hold', recent: 0 })).toThrow(code('invalid_selection_rule'));
  });
});

describe('Availability', () => {
  it('always on when nothing limits it', () => {
    expect(Availability.from(undefined).stateOn(LocalDate.parse('2030-01-06'))).toBe('on');
  });

  it('a span, listed dates on and off, and off from a date', () => {
    const availability = Availability.from({ span: { from: '2030-01-06', until: '2030-02-24' }, on: ['2030-03-03'], off: ['2030-01-13'], offFrom: '2030-02-17' });
    const state = (date) => availability.stateOn(LocalDate.parse(date));
    expect(state('2029-12-30')).toBe('absent');
    expect(state('2030-01-06')).toBe('on');
    expect(state('2030-01-13')).toBe('off');
    expect(state('2030-02-17')).toBe('off');
    expect(state('2030-03-03')).toBe('on');
    expect(state('2030-03-10')).toBe('absent');
    expect(Availability.from(availability.toPlain()).toPlain()).toEqual(availability.toPlain());
  });

  it('on no date when its dates are an empty list and it has no span (an item unticked on every date)', () => {
    const none = Availability.from({ on: [] });
    expect(none.stateOn(LocalDate.parse('2030-01-06'))).toBe('absent');
    expect(none.toPlain()).toEqual({ on: [] });
    expect(Availability.from(none.toPlain()).stateOn(LocalDate.parse('2030-02-03'))).toBe('absent');
    // No `on` at all is still every date; an empty list beside a span says nothing more than the span.
    expect(Availability.from({}).stateOn(LocalDate.parse('2030-01-06'))).toBe('on');
    expect(Availability.from({ span: { from: '2030-01-06' }, on: [] }).toPlain()).toEqual({ span: { from: '2030-01-06' } });
  });

  it('only on its dates when it has dates and no span', () => {
    const availability = Availability.from({ on: ['2030-01-06'] });
    expect(availability.stateOn(LocalDate.parse('2030-01-06'))).toBe('on');
    expect(availability.stateOn(LocalDate.parse('2030-01-13'))).toBe('absent');
  });
});

describe('Section, Placement and Selection', () => {
  it('a section lists its items by id', () => {
    const section = Section.from({ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] });
    expect(section.items.map(String)).toEqual(['item-a', 'item-b']);
    expect(section.toPlain()).toEqual({ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] });
    expect(() => Section.from({ id: 'a', title: 'A', items: ['item-a', 'item-a'] })).toThrow(code('invalid_section'));
  });

  it('a placement anchors after an item, at the start, or at the end', () => {
    expect(Placement.from({ section: 'opening', after: 'item-a' }).after.toString()).toBe('item-a');
    expect(Placement.from({ section: 'opening', after: 'start' }).after).toBe('start');
    expect(Placement.from({ section: 'opening' }).after).toBe('end');
    expect(Placement.from({ section: 'opening', after: 'once-quiz' }).toPlain()).toEqual({ section: 'opening', after: 'once-quiz' });
  });

  it('a selection is once or carry', () => {
    expect(Selection.from({ value: 'song:9', mode: 'once' }).toPlain()).toEqual({ value: 'song:9', mode: 'once' });
    expect(() => Selection.from({ value: 'song:9', mode: 'always' })).toThrow(code('invalid_selection'));
    expect(() => Selection.from({ mode: 'once' })).toThrow(code('invalid_selection'));
  });
});

describe('Recurrence rules are append-only', () => {
  const recurrence = Recurrence.from({ timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] });
  const today = LocalDate.parse('2030-01-10');

  it('a new rule needs since after today', () => {
    expect(() => recurrence.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-01-10'), today)).toThrow(code('recurrence_since_not_future'));
    const changed = recurrence.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-01-14'), today);
    expect(changed.rules.map((rule) => rule.day)).toEqual([DAY, OTHER_DAY]);
    expect(recurrence.rules).toHaveLength(1);
  });

  it('a later change replaces a rule not yet in force, never one in force', () => {
    const once = recurrence.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-02-01'), today);
    const twice = once.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-01-20'), today);
    expect(twice.toPlain().rules).toEqual([{ frequency: 'weekly', day: DAY }, { frequency: 'weekly', day: OTHER_DAY, since: '2030-01-20' }]);
  });

  it('restoring rules may only change rules not yet in force', () => {
    const changed = recurrence.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-01-14'), today);
    expect(changed.restore(recurrence.toPlain(), today).toPlain()).toEqual(recurrence.toPlain());
    expect(() => changed.restore(recurrence.toPlain(), LocalDate.parse('2030-01-14'))).toThrow(code('recurrence_since_not_future'));
  });

  it('a date on a superseded rule is recognised; with no rules nothing recurs', () => {
    const changed = recurrence.withRule({ frequency: 'weekly', day: OTHER_DAY }, LocalDate.parse('2030-01-14'), today);
    expect(changed.produces(LocalDate.parse('2030-01-20'))).toBe(false);
    expect(changed.matchesSupersededRule(LocalDate.parse('2030-01-20'))).toBe(true);
    expect(changed.produces(LocalDate.parse('2030-01-15'))).toBe(true);
    const none = Recurrence.from({ timezone: 'UTC', rolloverTime: '03:00', rules: [] });
    expect(none.hasRules).toBe(false);
    expect(none.datesBetween(LocalDate.parse('2030-01-01'), LocalDate.parse('2030-01-31'))).toEqual([]);
    expect(none.startsOn).toBe(null);
  });
});
