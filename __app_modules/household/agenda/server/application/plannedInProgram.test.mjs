import { describe, it, expect } from 'vitest';
import { programCommandFor, PROGRAM_PLANNED } from './plannedInProgram.mjs';

const series = { itemAliases: { 'row-song': 'song' } };
const program = {
  sections: [{ uid: 'main', rows: ['row-song', 'game'] }],
  rows: { 'row-song': { rule: { kind: 'repeat' }, cells: { '2026-01-11': { input: 'src:song/2', carry: true } } }, game: { rule: { kind: 'repeat' } } },
  people: [
    { id: 'p1', person: { kind: 'user', id: 'parent' } },
    { id: 'p2', person: { kind: 'guest', id: 'visitor' }, on: ['2026-01-11'] },
  ],
};
const at = (type, extra = {}) => ({ aggregate: 'family/2026-01-11', type, ...extra });
const translate = (command) => programCommandFor({ command, seriesId: 'family', series, program });

describe('a series command the program plans (Phase 9)', () => {
  it('skip, unskip, move and a note become the program\'s own commands for that date', () => {
    expect(translate(at('skip'))).toEqual({ type: 'skip-occurrence', date: '2026-01-11', skipped: true });
    expect(translate(at('unskip'))).toEqual({ type: 'skip-occurrence', date: '2026-01-11', skipped: false });
    expect(translate(at('move', { to: '2026-01-13' }))).toEqual({ type: 'move-occurrence', date: '2026-01-11', held_on: '2026-01-13' });
    expect(translate(at('move', { to: '2026-01-11' }))).toEqual({ type: 'move-occurrence', date: '2026-01-11', held_on: null });
    expect(translate(at('setNote', { value: 'Bring snacks' }))).toEqual({ type: 'set-note', date: '2026-01-11', note: 'Bring snacks' });
    expect(translate(at('setNote', { value: null }))).toEqual({ type: 'set-note', date: '2026-01-11', note: null });
  });

  it('presence: away and back for someone always here, added and removed for one date', () => {
    expect(translate(at('setPresence', { ref: 'user:parent', state: 'away' })))
      .toEqual({ type: 'set-away', date: '2026-01-11', person: { kind: 'user', id: 'parent' }, away: true });
    expect(translate(at('setPresence', { ref: 'user:parent', state: 'none' })))
      .toEqual({ type: 'set-away', date: '2026-01-11', person: { kind: 'user', id: 'parent' }, away: false });
    expect(translate(at('setPresence', { ref: 'guest:visitor', state: 'none' })))
      .toEqual({ type: 'remove-person', date: '2026-01-11', person: { kind: 'guest', id: 'visitor' } });
    expect(translate(at('setPresence', { ref: 'guest:newcomer', state: 'added' })))
      .toEqual({ type: 'add-person', date: '2026-01-11', person: { kind: 'guest', id: 'newcomer' }, id: 'newcomer' });
    expect(translate(at('setPresence', { ref: 'guest:visitor', state: 'added' })))
      .toEqual({ type: 'add-person', date: '2026-01-11', person: { kind: 'guest', id: 'visitor' }, id: 'p2' });
  });

  it('a selection is the date\'s cell of the item\'s row (through the series\' aliases); clearing it clears the cell', () => {
    expect(translate(at('changeItem', { itemId: 'song', change: { selection: { value: 'src:song/3', mode: 'once' } } })))
      .toEqual({ type: 'set-cell', date: '2026-01-11', row: 'row-song', value: { input: 'src:song/3', once: true, carry: false } });
    expect(translate(at('changeItem', { itemId: 'game', change: { selection: { value: 'app:game', mode: 'carry' } } })))
      .toEqual({ type: 'set-cell', date: '2026-01-11', row: 'game', value: { input: 'app:game', carry: true } });
    expect(translate(at('changeItem', { itemId: 'song', change: { selection: null } })))
      .toEqual({ type: 'clear-cell', date: '2026-01-11', row: 'row-song' });
  });

  it('a series item\'s title or label is its row\'s', () => {
    expect(translate({ aggregate: 'series', type: 'changeItem', itemId: 'song', change: { title: 'Hymn', label: null } }))
      .toEqual({ type: 'update-row', row: 'row-song', changes: { title: 'Hymn', label: null } });
  });

  it('anything the program cannot say is not translated', () => {
    expect(translate(at('changeItem', { itemId: 'song', change: { selection: { value: 'x', mode: 'once' }, hidden: true } }))).toBeNull();
    expect(translate(at('changeItem', { itemId: 'nothing', change: { selection: null } }))).toBeNull();
    expect(translate(at('addItem', { item: {} }))).toBeNull();
    expect(translate({ aggregate: 'series', type: 'changeItem', itemId: 'song', change: { target: 'x' } })).toBeNull();
    expect(translate({ aggregate: 'series', type: 'addItem', item: {} })).toBeNull();
    expect(translate({ aggregate: 'family/2026-01-11-1', type: 'skip' })).toBeNull();
    expect(translate({ aggregate: 'other/2026-01-11', type: 'skip' })).toBeNull();
    expect(translate(at('setPresence', { ref: 'nobody', state: 'away' }))).toBeNull();
    expect(PROGRAM_PLANNED.has('skip')).toBe(true);
  });
});
