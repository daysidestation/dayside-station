// Journey: the planner on the series (Phase 10, the table says `planner: 'series'`).
// Every edit is made as before, and what it changed goes out as one op of
// series commands under the edit's own op id, with the planner's words for it;
// its undo is the series' undo of that op. The meeting day is a series command.
// "Changes this week" lists the edits in those words, and one made before the
// switch says it can no longer be undone. (What the commands do to the series
// files is the server's: seriesCommandsFor.test.mjs and plannerUi.route.test.mjs.)
import { describe, expect, it, vi } from 'vitest';
import {
  cardIn, cellAt, enter, fireEvent, pick, renderPlanner, screen, searchInput, waitFor, waitForTable, within,
} from './harness.jsx';
import { eveningSeries } from './fixtures.js';
import { sentCommands, useJourneySetup } from './journeySetup.js';

vi.mock('../../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

useJourneySetup();

const NEXT = '2026-01-11';
const NEXT_LABEL = 'Sun, Jan 11';

function onSeries(extra = {}) {
  return { ...eveningSeries(), plannerSeries: true, ...extra };
}

function seriesOps(server) {
  return server.requests.filter(([kind, body]) => kind === 'dateCommands' && body.said).map(([, body]) => body);
}

async function chooseMenuItem(name) {
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

describe('the planner on the series', () => {
  it('a pick for one week goes out as the date\'s selection, in the planner\'s words, and undoes as the series\' op', async () => {
    const { client } = renderPlanner({ fixture: onSeries() });
    await waitForTable();
    fireEvent.click(await cardIn(cellAt(NEXT, 'Story')));
    const input = await searchInput(cellAt(NEXT, 'Story'));
    await pick(input, 'Episode Five');
    enter(input);
    await waitFor(() => expect(seriesOps(client)).toHaveLength(1));
    const [op] = seriesOps(client);
    expect(op.commands).toEqual([{
      aggregate: `series-a/${NEXT}`, type: 'changeItem', itemId: 'item-story',
      change: { selection: expect.objectContaining({ value: 'src:episode/5', mode: 'once' }) },
    }]);
    expect(op.said).toMatchObject({ type: 'set-cell', row: 'story', date: NEXT, value: { input: 'src:episode/5' } });
    // Nothing went to the program's command route.
    expect(sentCommands(client)).toEqual([]);
    const toast = (await screen.findAllByRole('button', { name: 'Undo' }))[0];
    fireEvent.click(toast);
    await waitFor(() => expect(client.requests).toContainEqual(['undoDateChange', op.op_id]));
  });

  it('a date skipped is the date\'s skip', async () => {
    const { client } = renderPlanner({ fixture: onSeries() });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: `More for ${NEXT_LABEL}` }));
    await chooseMenuItem('No Family Night this week');
    await waitFor(() => expect(client.requests.some(([kind, body]) => kind === 'dateCommands'
      && body.commands.some((command) => command.aggregate === `series-a/${NEXT}` && command.type === 'skip'))).toBe(true));
    expect(sentCommands(client)).toEqual([]);
  });

  it('the meeting day is one series command from the first new-day date', async ({ onTestFinished }) => {
    // Match the fixture clock. The modal refuses a day change on meeting night.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-06T12:00:00Z'));
    onTestFinished(() => vi.useRealTimers());
    const { client } = renderPlanner({ fixture: onSeries({ now: () => new Date('2026-01-06T12:00:00Z') }) });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await chooseMenuItem('Meeting day…');
    const dialog = await screen.findByRole('dialog', { name: 'Meeting day' });
    fireEvent.click(within(dialog).getByRole('textbox', { name: 'Meets on' }));
    // The day list opens in a portal beside the modal, which the modal marks aria-hidden.
    fireEvent.click(await screen.findByRole('option', { name: 'Saturday', hidden: true }));
    await within(dialog).findByTestId('meeting-day-preview');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(seriesOps(client)).toHaveLength(1));
    expect(seriesOps(client)[0].commands).toEqual([{
      aggregate: 'series', type: 'changeRecurrence', rule: { frequency: 'weekly', day: 'saturday' }, since: expect.any(String),
    }]);
    // From the first Saturday the modal previewed (the modal reads the wall clock).
    expect(new Date(`${seriesOps(client)[0].commands[0].since}T00:00:00Z`).getUTCDay()).toBe(6);
    expect(client.requests.some(([kind]) => kind === 'changeMeetingDay')).toBe(false);
  });

  it('"Changes this week" lists a planner edit in its words, and one from before the switch cannot be undone', async () => {
    const { client } = renderPlanner({ fixture: onSeries() });
    await waitForTable();
    client.seedJournal({
      op_id: 'op-old', at: '2026-01-03T10:00:00Z', type: 'set-note', undoable: false,
      target: { date: NEXT }, after: { note: 'Bring snacks' },
    });
    client.seedJournal({
      op_id: 'op-new', at: '2026-01-04T18:00:00Z', type: 'set-cell-on', actor: 'person-1',
      said: { type: 'set-cell-on', row: 'review', date: NEXT, on: false },
    });
    fireEvent.click(screen.getByRole('button', { name: `More for ${NEXT_LABEL}` }));
    await chooseMenuItem('Changes this week');
    const dialog = await screen.findByRole('dialog', { name: `Changes for ${NEXT_LABEL}` });
    await waitFor(() => expect(within(dialog).getAllByText(/Review/).length).toBeGreaterThan(0));
    expect(within(dialog).getByText('Can no longer be undone')).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: 'Restore' })).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(client.requests).toContainEqual(['undoDateChange', 'op-new']));
  });
});
