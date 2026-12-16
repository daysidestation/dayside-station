import { describe, expect, it, vi } from 'vitest';
import { toSeriesEdits } from './seriesEdits.js';
import { programSender } from './useProgramOutbox.js';
import { eveningSeries } from './journeys/fixtures.js';

function shownTable() {
  const { series, program } = eveningSeries();
  const game = program.rows.game;
  game.setup = {
    schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'plan' },
    consumer: { id: 'item-type-a', version: 1 }, settings: { rounds: 1 },
  };
  return {
    series: { ...series }, program, planner: 'series', current: { date: '2026-01-11' },
    itemIds: Object.fromEntries(Object.keys(program.rows).map((rowId) => [rowId, `item-${rowId}`])),
  };
}

describe('toSeriesEdits: every edit is sent or refused, never lost', () => {
  it('a settings edit no parameter editor can read is refused, not sent empty', () => {
    const table = shownTable();
    const setup = { ...table.program.rows.game.setup, settings: { rounds: 4 } };
    const [edit] = toSeriesEdits(table, [{ op_id: 'op-1', type: 'update-row', row: 'game', changes: { setup } }], { editors: null });
    expect(edit.refusal).toBe('not_on_series');
    const editors = { resolve: () => ({ parametersOf: (settings) => ({ schemaVersion: 1, item: { ...settings } }) }) };
    const [said] = toSeriesEdits(table, [{ op_id: 'op-2', type: 'update-row', row: 'game', changes: { setup } }], { editors });
    expect(said.refusal).toBeUndefined();
    expect(said.series).toEqual([expect.objectContaining({ type: 'changeItem', itemId: 'item-game', change: { defaults: expect.objectContaining({ item: { rounds: 4 } }) } })]);
  });

  it('an option the series cannot hold (not one value) is refused', () => {
    const table = shownTable();
    const item = { ...table.program.rows.review.item, playlist: ['a', 'b'] };
    const [edit] = toSeriesEdits(table, [{ op_id: 'op-3', type: 'update-row', row: 'review', changes: { item } }]);
    expect(edit.refusal).toBe('not_on_series');
  });

  it('an edit that changes nothing sends nothing, and its undo sends nothing either', async () => {
    const table = shownTable();
    const [edit] = toSeriesEdits(table, [{ op_id: 'op-4', type: 'update-row', row: 'review', changes: { title: table.program.rows.review.title } }]);
    expect(edit.series).toEqual([]);
    const client = { dateCommands: vi.fn(), undoDateChange: vi.fn() };
    const send = programSender(client, 'series-a');
    expect(await send([edit])).toMatchObject({ applied: ['op-4'], rejected: [] });
    expect(await send([{ op_id: 'op-4:undo', type: 'undo', undoes: 'op-4', onSeries: true, nothing: true }])).toMatchObject({ applied: ['op-4:undo'], rejected: [] });
    expect(client.dateCommands).not.toHaveBeenCalled();
    expect(client.undoDateChange).not.toHaveBeenCalled();
  });
});
