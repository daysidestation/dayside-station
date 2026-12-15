import { expect, it } from 'vitest';
import { dateChangeEntry, mergeJournal } from './dateChangeEntries.mjs';

const record = (command, extra = {}) => ({ opId: 'op-1', index: 0, aggregate: 'series-a/2030-01-13', state: 'applied', at: '2030-01-10T10:00:00.000Z', command, inverse: null, ...extra });
const rowOf = (itemId) => ({ song: 'row-song' }[itemId] ?? null);

it('a date change reads as the planner journal names it', () => {
  expect(dateChangeEntry(record({ type: 'hide', itemId: 'song', hidden: true }), rowOf)).toEqual({
    op_id: 'op-1', at: '2030-01-10T10:00:00.000Z', type: 'hide', aggregate: 'series-a/2030-01-13',
    target: { date: '2030-01-13', aggregate: 'series-a/2030-01-13', row: 'row-song', hidden: true },
  });
  expect(dateChangeEntry(record({ type: 'addItem', item: { id: 'once-visitor-talk', title: 'Visitor talk' } }), rowOf).target.title).toBe('Visitor talk');
  expect(dateChangeEntry(record({ type: 'removeItem', itemId: 'once-visitor-talk' }, { inverse: { type: 'addItem', item: { title: 'Visitor talk' } } }), rowOf).target.title).toBe('Visitor talk');
  expect(dateChangeEntry(record({ type: 'setDisplayStart', value: '18:30' }), rowOf).target.value).toBe('18:30');
});

it('merges with the program journal, newest first, up to the limit', () => {
  const program = [{ op_id: 'p2', at: '2030-01-11T00:00:00.000Z' }, { op_id: 'p1', at: '2030-01-09T00:00:00.000Z' }];
  const dates = [{ op_id: 'd1', at: '2030-01-10T00:00:00.000Z' }];
  expect(mergeJournal(program, dates, 2).map((entry) => entry.op_id)).toEqual(['p2', 'd1']);
});

it('a bonus meeting\'s change names its date and its meeting (Phase 9)', () => {
  const added = dateChangeEntry(record({ type: 'addBonus', date: '2030-01-13', basis: 'empty', occurrenceId: 'series-a/2030-01-13-1' }, { aggregate: 'series-a/2030-01-13-1' }), rowOf);
  expect(added.target).toEqual({ date: '2030-01-13', aggregate: 'series-a/2030-01-13-1', bonus: true, basis: 'empty' });
  const cancelled = dateChangeEntry(record({ type: 'skip' }, { aggregate: 'series-a/2030-01-16' }), rowOf);
  expect(cancelled.target).toEqual({ date: '2030-01-16', aggregate: 'series-a/2030-01-16' });
});
