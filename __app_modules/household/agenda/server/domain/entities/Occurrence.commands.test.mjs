import { describe, expect, it } from 'vitest';
import { Occurrence } from './Occurrence.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { UNSET } from '../value-objects/ParameterSet.mjs';

const id = OccurrenceId.of('series-a', '2030-01-06');
const ctx = { opId: 'op-1', today: LocalDate.parse('2030-01-02') };
const code = (value) => expect.objectContaining({ name: 'ValidationError', code: value });

/** Applies a command and its inverse, and checks the occurrence is back where it was. */
function roundTrip(occurrence, command) {
  const before = JSON.stringify(occurrence.toPlain());
  const { inverse } = occurrence.apply(command, ctx);
  occurrence.apply(inverse, ctx);
  expect(JSON.stringify(occurrence.toPlain())).toBe(before);
}

describe('Occurrence contents for one date', () => {
  it('adds an item of any type, minting an occurrence-scope id from its title', () => {
    const occurrence = Occurrence.planned(id);
    const first = occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1', itemType: 'item-type-a' } }, ctx);
    const second = occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:2', itemType: 'item-type-b', placement: { section: 'opening', after: 'start' } } }, ctx);
    expect(first.result.itemId).toBe('once-quiz');
    expect(second.result.itemId).toBe('once-quiz-2');
    expect(second.command.item.id).toBe('once-quiz-2');
    expect(occurrence.oneOffItems.map((item) => [String(item.id), item.itemType])).toEqual([['once-quiz', 'item-type-a'], ['once-quiz-2', 'item-type-b']]);
    expect(occurrence.isDefault()).toBe(false);
    expect(first.inverse).toEqual({ type: 'removeItem', itemId: 'once-quiz' });
  });

  it('a one-off item is edited directly, and removed', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }, ctx);
    roundTrip(occurrence, { type: 'changeItem', itemId: 'once-quiz', change: { title: 'Big quiz', target: 'quiz:9' } });
    occurrence.apply({ type: 'changeItem', itemId: 'once-quiz', change: { title: 'Big quiz' } }, ctx);
    expect(occurrence.oneOffItems[0].title).toBe('Big quiz');
    roundTrip(occurrence, { type: 'removeItem', itemId: 'once-quiz' });
    expect(() => occurrence.apply({ type: 'hide', itemId: 'once-quiz' }, ctx)).toThrow(code('invalid_command'));
  });

  it('hides, places and swaps a series item, once or carry; each undoes', () => {
    const occurrence = Occurrence.planned(id);
    roundTrip(occurrence, { type: 'hide', itemId: 'item-a' });
    roundTrip(occurrence, { type: 'place', itemId: 'item-a', placement: { section: 'closing', after: 'item-c' } });
    roundTrip(occurrence, { type: 'changeItem', itemId: 'item-a', change: { selection: { value: 'song:9', mode: 'once' } } });
    occurrence.apply({ type: 'hide', itemId: 'item-a' }, ctx);
    occurrence.apply({ type: 'changeItem', itemId: 'item-b', change: { selection: { value: 'song:9', mode: 'carry' } } }, ctx);
    expect(occurrence.itemChanges.get('item-a').hidden).toBe(true);
    expect(occurrence.itemChanges.get('item-b').selection.toPlain()).toEqual({ value: 'song:9', mode: 'carry' });
    occurrence.apply({ type: 'hide', itemId: 'item-a', hidden: false }, ctx);
    expect(occurrence.itemChanges.has('item-a')).toBe(false);
  });

  it('a per-person parameter for one date merges with earlier ones; unset is kept as an instruction', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.apply({ type: 'changeItem', itemId: 'item-a', change: { parameters: { perParticipant: { 'user:child-1': { mode: 'image' } } } } }, ctx);
    const { inverse } = occurrence.apply({ type: 'changeItem', itemId: 'item-a', change: { parameters: { item: { rounds: UNSET }, perParticipant: { 'user:child-2': { mode: 'reader' } } } } }, ctx);
    expect(occurrence.itemChanges.get('item-a').parameters.toPlain()).toEqual({
      schemaVersion: 0,
      item: { rounds: { $unset: true } },
      perParticipant: { 'user:child-1': { mode: 'image' }, 'user:child-2': { mode: 'reader' } },
    });
    occurrence.apply(inverse, ctx);
    expect(occurrence.itemChanges.get('item-a').parameters.toPlain().perParticipant).toEqual({ 'user:child-1': { mode: 'image' } });
  });

  it('a one-off guest and a standing member away', () => {
    const occurrence = Occurrence.planned(id);
    roundTrip(occurrence, { type: 'setPresence', ref: 'guest:guest-1', state: 'added' });
    occurrence.apply({ type: 'setPresence', ref: 'guest:guest-1', state: 'added' }, ctx);
    occurrence.apply({ type: 'setPresence', ref: 'user:parent-1', state: 'away' }, ctx);
    expect(occurrence.presence).toEqual({ away: ['user:parent-1'], added: ['guest:guest-1'] });
    occurrence.apply({ type: 'setPresence', ref: 'user:parent-1', state: 'none' }, ctx);
    expect(occurrence.presence.away).toEqual([]);
  });

  it('title, note and display start are per date and undo', () => {
    const occurrence = Occurrence.planned(id);
    roundTrip(occurrence, { type: 'setTitle', value: 'Holiday night' });
    roundTrip(occurrence, { type: 'setNote', value: 'Bring snacks' });
    roundTrip(occurrence, { type: 'setDisplayStart', value: '18:30' });
    expect(() => occurrence.apply({ type: 'setDisplayStart', value: '6pm' }, ctx)).toThrow(code('invalid_occurrence'));
  });

  it('round-trips everything it stores, and an unchanged date stores nothing new', () => {
    const occurrence = Occurrence.planned(id);
    expect(occurrence.toPlain()).toEqual({ id: 'series-a/2030-01-06', origin: 'recurring', status: 'planned' });
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }, ctx);
    occurrence.apply({ type: 'changeItem', itemId: 'item-a', change: { hidden: true, parameters: { item: { rounds: 3 } } } }, ctx);
    occurrence.apply({ type: 'setPresence', ref: 'guest:guest-1', state: 'added' }, ctx);
    occurrence.apply({ type: 'setTitle', value: 'Special' }, ctx);
    const again = Occurrence.fromPlain(structuredClone(occurrence.toPlain()));
    expect(again.toPlain()).toEqual(occurrence.toPlain());
  });

  it('an unknown command is refused', () => {
    expect(() => Occurrence.planned(id).apply({ type: 'explode' }, ctx)).toThrow(code('invalid_command'));
  });
});

describe('Occurrence schedule commands', () => {
  it('skip and unskip undo each other, and skip keeps movedTo', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.apply({ type: 'move', to: '2030-01-08' }, ctx);
    const { inverse } = occurrence.apply({ type: 'skip' }, ctx);
    expect(inverse).toEqual({ type: 'unskip' });
    expect(occurrence.movedTo.toString()).toBe('2030-01-08');
    occurrence.apply(inverse, ctx);
    expect(occurrence).toMatchObject({ status: 'planned' });
    expect(occurrence.movedTo.toString()).toBe('2030-01-08');
  });

  it('move keeps the original id; moved twice overwrites; moved back is not moved', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.apply({ type: 'move', to: '2030-01-08' }, ctx);
    const { inverse } = occurrence.apply({ type: 'move', to: '2030-01-09' }, ctx);
    expect(occurrence.id.toString()).toBe('series-a/2030-01-06');
    expect(occurrence.effectiveDate.toString()).toBe('2030-01-09');
    expect(inverse).toEqual({ type: 'move', to: '2030-01-08' });
    occurrence.apply({ type: 'move', to: '2030-01-06' }, ctx);
    expect(occurrence.movedTo).toBe(null);
  });

  it('a move into the past is refused', () => {
    expect(() => Occurrence.planned(id).apply({ type: 'move', to: '2030-01-01' }, ctx)).toThrow(code('move_into_past'));
  });

  it('a display-start change changes no date, closing or status', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.apply({ type: 'setDisplayStart', value: '19:00' }, ctx);
    expect(occurrence.effectiveDate.toString()).toBe('2030-01-06');
    expect(occurrence.status).toBe('planned');
    expect(occurrence.outcomeAtClose()).toBe('lapsed');
  });

  it('an extra meeting has a basis; only an extra may start empty', () => {
    const extra = Occurrence.extra(OccurrenceId.of('series-a', '2030-01-08'), { basis: 'empty' });
    expect(extra.toPlain()).toEqual({ id: 'series-a/2030-01-08', origin: 'extra', basis: 'empty', status: 'planned' });
    expect(extra.isDefault()).toBe(false);
    expect(() => Occurrence.fromPlain({ id: 'series-a/2030-01-06', origin: 'recurring', basis: 'empty', status: 'planned' })).toThrow(code('invalid_occurrence'));
  });

  it('every command is refused once the date is closed', () => {
    const occurrence = Occurrence.planned(id);
    occurrence.close('lapsed', { at: new Date('2030-01-07T11:00:00Z'), on: LocalDate.parse('2030-01-07') });
    for (const command of [{ type: 'skip' }, { type: 'addItem', item: { title: 'Quiz' } }, { type: 'hide', itemId: 'item-a' }, { type: 'setTitle', value: 'x' }]) {
      expect(() => occurrence.apply(command, ctx)).toThrow(code('occurrence_closed'));
    }
  });
});
