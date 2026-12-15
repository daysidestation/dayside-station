import { describe, it, expect } from 'vitest';
import { readClosedHeldState, readHeldState, withHeldMeeting } from './heldHistory.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

// A rotation row `s` that played song:2 on the 13th, then a one-off song:9 on the 20th.
const plan = (date, input) => ({ plan_id: writtenPlanId(date), list: { sections: [{ uid: 'main', items: [{ uid: 's', input, active: true }] }] } });
const rows = { s: { rule: { kind: 'rotate' }, cells: { '2030-01-20': { input: 'song:9', once: true } } } };

describe('where a rule stands after a held one-off value', () => {
  it('the old held history: a `once` cell moves nothing, though it played', async () => {
    const [first, second] = [writtenPlanId('2030-01-13'), writtenPlanId('2030-01-20')];
    const plans = { [first]: plan('2030-01-13', 'song:2'), [second]: plan('2030-01-20', 'song:9') };
    const store = {
      readHistory: async () => ({ held: { '2030-01-13': { plan_id: first, rows: { s: 's' } }, '2030-01-20': { plan_id: second, rows: { s: 's' } } } }),
      readPlanFile: async ({ planId }) => plans[planId],
    };
    const state = await readHeldState({ store, householdId: 'home', seriesId: 'x', rows });
    expect(state.held.s).toBe('song:2');
    // What it played is still what it played (the dual-write check compares that).
    expect(state.played.s).toBe('song:9');
    expect(state.history.s).toEqual(['song:9', 'song:2']);
    // Without the program's cells (as before) the one-off value would stand as the rule's place.
    expect((await readHeldState({ store, householdId: 'home', seriesId: 'x' })).held.s).toBe('song:9');
  });

  it('one more held meeting: the same', () => {
    const empty = { lastHeldDate: '2030-01-13', columns: [], held: { s: 'song:2' }, history: { s: ['song:2'] } };
    const state = withHeldMeeting(empty, { date: '2030-01-20', plan: plan('2030-01-20', 'song:9'), rows: { s: 's' }, programRows: rows });
    expect(state.held.s).toBe('song:2');
    expect(state.played.s).toBe('song:9');
    expect(state.history.s).toEqual(['song:9', 'song:2']);
  });

  it('the closed date files: the cursor each held date froze, even without the program', async () => {
    const closedOn = (date, value, cursor) => ({
      id: { date, sequence: 0 }, status: 'held', origin: 'recurring',
      held: { items: [{ itemId: 's', title: 'Song', value }], played: { s: { value, cursor } } },
    });
    const repository = { listClosed: async () => [closedOn('2030-01-13', 'song:2', 'song:2'), closedOn('2030-01-20', 'song:9', 'song:2')] };
    const state = await readClosedHeldState({ repository, householdId: 'home', seriesId: 'x', rows });
    expect(state.held.s).toBe('song:2');
    expect(state.played.s).toBe('song:9');
    // Without the program it still goes by the frozen cursor.
    expect((await readClosedHeldState({ repository, householdId: 'home', seriesId: 'x' })).held.s).toBe('song:2');
    expect(state.history.s).toEqual(['song:9', 'song:2']);
  });

  it('a same-day bonus keeps its own frozen cursors: the meeting it met beside still reads its own', async () => {
    const id = (date, sequence) => ({ date, sequence, toString: () => (sequence ? `x/${date}-${sequence}` : `x/${date}`) });
    const sunday = {
      id: id('2030-01-20', 0), status: 'held', origin: 'recurring',
      held: { items: [{ itemId: 's', title: 'Song', value: 'song:9' }], played: { s: { value: 'song:9', cursor: 'song:2' } } },
    };
    // An empty-basis bonus the same evening: it played no song, so it froze no cursor for the row.
    const bonus = {
      id: id('2030-01-20', 1), status: 'held', origin: 'extra', effectiveDate: { toString: () => '2030-01-20' }, title: 'Extra',
      held: { items: [{ itemId: 'game', title: 'Game', value: 'app:game' }], played: { game: { value: 'app:game', cursor: null } } },
    };
    const repository = { listClosed: async () => [sunday, bonus] };
    const state = await readClosedHeldState({ repository, householdId: 'home', seriesId: 'x' });
    expect(state.held.s).toBe('song:2');
    expect(state.played.s).toBe('song:9');
  });
});
