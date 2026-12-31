import { describe, expect, it } from 'vitest';
import { changeStage, emptyStage, newerStage, PLACE_MAX } from './stageLedger.mjs';

const run = (...steps) => steps.reduce((now, [from, message]) => {
  const answer = changeStage(now, from, message);
  if (!answer.ok) throw new Error(answer.code);
  return answer.stage;
}, emptyStage);
const open = (opening, id = 'book:1') => ['caller', { do: 'open', item: { opening, provider: 'made.up', id, title: 'A book', data: { pages: 8 } } }];
const place = (from, opening, page) => [from, { do: 'place', opening, place: { page } }];

describe('the stage the station keeps', () => {
  it('keeps the place of a called person who leads, for a caller that comes back', () => {
    const now = run(open('a'), ['caller', { do: 'lead', opening: 'a', lead: 'called' }], place('called', 'a', 3));
    expect(now).toMatchObject({ number: 3, lead: 'called', place: { page: 3 }, item: { id: 'book:1', data: { pages: 8 } } });
  });
  it('takes a place only from the end that leads, also just after the lead changed', () => {
    const now = run(open('a'), ['caller', { do: 'lead', opening: 'a', lead: 'called' }]);
    expect(changeStage(now, 'caller', place('caller', 'a', 9)[1])).toEqual({ ok: false, code: 'NOT_LEADING' });
  });
  it('does not let a late page from a closed book turn the same book opened again', () => {
    const now = run(open('a'), ['caller', { do: 'close', opening: 'a' }], open('b'));
    expect(changeStage(now, 'caller', place('caller', 'a', 7)[1])).toEqual({ ok: false, code: 'NOT_OPEN' });
    expect(changeStage(now, 'caller', { do: 'close', opening: 'a' })).toEqual({ ok: false, code: 'NOT_OPEN' });
  });
  it('refuses close, lead, and place changes when no item is open', () => {
    expect(changeStage(emptyStage, 'caller', { do: 'close' })).toEqual({ ok: false, code: 'NOT_OPEN' });
    expect(changeStage(emptyStage, 'caller', { do: 'lead', lead: 'called' })).toEqual({ ok: false, code: 'NOT_OPEN' });
    expect(changeStage(emptyStage, 'caller', { do: 'place', place: { page: 3 } })).toEqual({ ok: false, code: 'NOT_OPEN' });
  });
  it('lets the called person choose how it looks, and not what is open or where', () => {
    const now = run(open('a'), ['called', { do: 'show', size: 'full', layout: 'focus' }]);
    expect(now).toMatchObject({ size: 'full', layout: 'focus' });
    for (const message of [open('b')[1], { do: 'close', opening: 'a' }, { do: 'lead', opening: 'a', lead: 'called' }, { do: 'show', way: 'shell' }])
      expect(changeStage(now, 'called', message)).toEqual({ ok: false, code: 'NOT_YOURS' });
  });
  it('refuses what is malformed or too large, and changes nothing', () => {
    const now = run(open('a'));
    for (const message of [null, {}, { do: 'open' }, { do: 'show' }, { do: 'show', size: 'huge' }, { do: 'place', opening: 'a', place: 4 },
      { do: 'place', opening: 'a', place: { x: 'x'.repeat(PLACE_MAX) } }]) expect(changeStage(now, 'caller', message).ok).toBe(false);
  });
  it('goes back from "away" when something new is opened', () => {
    expect(run(open('a'), ['called', { do: 'show', size: 'away' }], open('b')).size).toBe('beside');
  });
  it('refuses display changes from an unknown end', () => {
    const now = run(open('a'));
    expect(changeStage(now, 'unknown', { do: 'show', size: 'full' })).toEqual({ ok: false, code: 'NOT_YOURS' });
  });
  it('is taken by an end only when it is newer', () => {
    const old = run(open('a')), late = run(open('a'), place('caller', 'a', 2));
    expect(newerStage(old, late)).toBe(late);
    expect(newerStage(late, old)).toBe(late);
    expect(newerStage(late, { ...late })).toBe(late);
    expect(newerStage(late, null)).toBe(late);
  });
});
