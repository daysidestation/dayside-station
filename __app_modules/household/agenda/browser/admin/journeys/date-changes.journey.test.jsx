// Journey: a date's own changes, offered once the household reads its open
// dates from the series files (the table says `dateChanges`). Something on one
// date only, an item hidden on one date, the date's own start time, and a
// meeting held on another day reading as moved. With `dateChanges` off none of
// it is offered.
import { describe, expect, it, vi } from 'vitest';
import {
  cellAt, enter, expectOwnerWords, fireEvent, narrowScreen, pick, renderPlanner, rowIndexOf, screen, waitFor, waitForTable,
  within,
} from './harness.jsx';
import { eveningSeries } from './fixtures.js';
import { useJourneySetup } from './journeySetup.js';

vi.mock('../../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

useJourneySetup();

const NEXT = '2026-01-11';
const NEXT_LABEL = 'Sun, Jan 11';
const LATER = '2026-01-18';

function withDateChanges(extra = {}) {
  return { ...eveningSeries(), dateChanges: true, ...extra };
}

/** Every date-own op the planner sent, in order. */
function dateOps(server) {
  return server.requests.filter(([kind]) => kind === 'dateCommands').map(([, body]) => body);
}

async function openColumnMenu(label) {
  fireEvent.click(screen.getByRole('button', { name: `More for ${label}` }));
}

async function openCellMenu(date, row) {
  const cell = cellAt(date, row);
  fireEvent.click(within(cell).getByRole('button', { name: new RegExp(`^More for ${row} on `) }));
}

async function chooseMenuItem(name) {
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

describe('a date\'s own changes', () => {
  it('adds something to one date only, and takes it off again from its cell', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openColumnMenu(NEXT_LABEL);
    await chooseMenuItem('Add to this date only…');
    const dialog = await screen.findByRole('dialog', { name: `Add to ${NEXT_LABEL} only` });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Visitor talk' } });
    const search = within(dialog).getByLabelText('Search for what it plays');
    await pick(search, 'A Winter Film');
    enter(search);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(dateOps(client)).toEqual([{
      op_id: expect.any(String),
      commands: [{
        aggregate: `series-a/${NEXT}`,
        type: 'addItem',
        item: { title: 'Visitor talk', target: 'src:film/1', action: 'Play' },
      }],
    }]));
    await waitFor(() => expect(rowIndexOf('Visitor talk')).toBeGreaterThanOrEqual(0));
    await waitFor(() => expect(within(cellAt(NEXT, 'Visitor talk')).getByText('A Winter Film')).toBeTruthy());
    // Not on any other date: no checkbox, nothing to choose.
    const later = cellAt(LATER, 'Visitor talk');
    expect(within(later).queryByRole('checkbox')).toBeNull();
    expect(later.textContent).toBe('');
    // The row itself cannot be switched off, moved or copied: it is that date's.
    expect(screen.queryByRole('checkbox', { name: 'Visitor talk active' })).toBeNull();
    expect(screen.getByText(`Added Visitor talk to ${NEXT_LABEL} only`)).toBeTruthy();

    await openCellMenu(NEXT, 'Visitor talk');
    await chooseMenuItem('Remove from this date');
    await waitFor(() => expect(dateOps(client)[1].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'removeItem', itemId: 'once-visitor-talk' },
    ]));
    await waitFor(() => expect(rowIndexOf('Visitor talk')).toBe(-1));
    expectOwnerWords();
  });

  it('hides an item on one date, reads as hidden, and shows it again', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openCellMenu(NEXT, 'Review');
    await chooseMenuItem('Hide on this date');
    await waitFor(() => expect(dateOps(client)[0].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'hide', itemId: 'item-review', hidden: true },
    ]));
    await waitFor(() => expect(within(cellAt(NEXT, 'Review')).getByText('Hidden on this date')).toBeTruthy());
    // Only that date: the next one still has it, and the hidden cell has no checkbox to confuse it with "off".
    expect(within(cellAt(LATER, 'Review')).queryByText('Hidden on this date')).toBeNull();
    expect(within(cellAt(NEXT, 'Review')).queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(`Review hidden on ${NEXT_LABEL}`)).toBeTruthy();

    await openCellMenu(NEXT, 'Review');
    await chooseMenuItem('Show on this date');
    await waitFor(() => expect(dateOps(client)[1].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'hide', itemId: 'item-review', hidden: false },
    ]));
    await waitFor(() => expect(within(cellAt(NEXT, 'Review')).queryByText('Hidden on this date')).toBeNull());
    expectOwnerWords();
  });

  it('undoes a date\'s own change from its toast', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openCellMenu(NEXT, 'Game');
    await chooseMenuItem('Hide on this date');
    await waitFor(() => expect(within(cellAt(NEXT, 'Game')).getByText('Hidden on this date')).toBeTruthy());
    const toast = screen.getByText(`Game hidden on ${NEXT_LABEL}`).closest('.mantine-Notification-root');
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(client.requests.some(([kind, opId]) => kind === 'undoDateChange' && opId === dateOps(client)[0].op_id)).toBe(true));
    await waitFor(() => expect(within(cellAt(NEXT, 'Game')).queryByText('Hidden on this date')).toBeNull());
  });

  it('sets the date\'s own start time from its menu, shows it in the heading, and clears it', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openColumnMenu(NEXT_LABEL);
    await chooseMenuItem('Start time…');
    const dialog = await screen.findByRole('dialog', { name: `Start time for ${NEXT_LABEL}` });
    fireEvent.change(within(dialog).getByLabelText('Starts at'), { target: { value: '18:30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dateOps(client)[0].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'setDisplayStart', value: '18:30' },
    ]));
    const heading = () => document.querySelector(`[data-column-heading="${NEXT}"]`);
    await waitFor(() => expect(heading().textContent).toContain('6:30 PM'));
    expect(screen.getByText(`${NEXT_LABEL} starts at 6:30 PM`)).toBeTruthy();

    await openColumnMenu(NEXT_LABEL);
    await chooseMenuItem('Start time…');
    const again = await screen.findByRole('dialog', { name: `Start time for ${NEXT_LABEL}` });
    expect(within(again).getByLabelText('Starts at').value).toBe('18:30');
    fireEvent.click(within(again).getByRole('button', { name: 'Usual time' }));
    await waitFor(() => expect(dateOps(client)[1].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'setDisplayStart', value: null },
    ]));
    await waitFor(() => expect(heading().textContent).not.toContain('6:30 PM'));
    expectOwnerWords();
  });

  it('a meeting held on another day reads as moved', async () => {
    const fixture = withDateChanges();
    fixture.program.occurrences = { [NEXT]: { held_on: '2026-01-13' } };
    renderPlanner({ fixture });
    await waitForTable();
    const heading = document.querySelector(`[data-column-heading="${NEXT}"]`);
    expect(heading.textContent).toContain('Tue, Jan 13');
    expect(heading.textContent).toContain('Moved from Sun, Jan 11');
  });

  it('lists a date\'s own changes in "Changes this week", in the household\'s words, and restores one', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openCellMenu(NEXT, 'Review');
    await chooseMenuItem('Hide on this date');
    await waitFor(() => expect(within(cellAt(NEXT, 'Review')).getByText('Hidden on this date')).toBeTruthy());
    await openColumnMenu(NEXT_LABEL);
    await chooseMenuItem('Changes this week');
    const dialog = await screen.findByRole('dialog', { name: `Changes for ${NEXT_LABEL}` });
    await waitFor(() => expect(within(dialog).getByText(`Review hidden on ${NEXT_LABEL}`)).toBeTruthy());
    expectOwnerWords();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(client.requests.some(([kind]) => kind === 'undoDateChange')).toBe(true));
    await waitFor(() => expect(within(cellAt(NEXT, 'Review')).queryByText('Hidden on this date')).toBeNull());
  });

  it('on a phone the row\'s menu hides an item on the date shown (no cell menu to aim at)', async () => {
    narrowScreen();
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Review' }));
    await chooseMenuItem('Hide on this date');
    await waitFor(() => expect(dateOps(client)[0].commands).toEqual([
      { aggregate: 'series-a/2026-01-04', type: 'hide', itemId: 'item-review', hidden: true },
    ]));
    await waitFor(() => expect(within(cellAt('2026-01-04', 'Review')).getByText('Hidden on this date')).toBeTruthy());
    expect(screen.getByText('Review hidden tonight')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Review' }));
    await chooseMenuItem('Show on this date');
    await waitFor(() => expect(dateOps(client)[1].commands[0]).toMatchObject({ type: 'hide', hidden: false }));
  });

  it('offers none of it while the household still reads the program', async () => {
    const fixture = eveningSeries();
    fixture.program.occurrences = { [NEXT]: { held_on: '2026-01-13' } };
    renderPlanner({ fixture });
    await waitForTable();
    await openColumnMenu('Tue, Jan 13');
    await screen.findByRole('menuitem', { name: 'Changes this week' });
    expect(screen.queryByRole('menuitem', { name: 'Add to this date only…' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Start time…' })).toBeNull();
    expect(within(cellAt(NEXT, 'Review')).queryByRole('button', { name: /^More for / })).toBeNull();
    expect(document.querySelector(`[data-column-heading="${NEXT}"]`).textContent).not.toContain('Moved');
  });
});

describe('a date\'s own place for an item (Phase 9)', () => {
  it('places an item after another on one date only, as its own command', async () => {
    const { client } = renderPlanner({ fixture: withDateChanges() });
    await waitForTable();
    await openCellMenu(NEXT, 'Game');
    await chooseMenuItem('Place on this date…');
    const dialog = await screen.findByRole('dialog', { name: `Place Game on ${NEXT_LABEL}` });
    fireEvent.click(within(dialog).getByRole('textbox', { name: 'Comes' }));
    fireEvent.click(await screen.findByRole('option', { name: 'After Review', hidden: true }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Place' }));
    await waitFor(() => expect(dateOps(client)[0].commands).toEqual([
      { aggregate: `series-a/${NEXT}`, type: 'place', itemId: 'item-game', placement: { section: 'main', after: 'item-review' } },
    ]));
    expect(await screen.findByText(`Moved Game on ${NEXT_LABEL}`)).toBeTruthy();
    // Opened again, it says where the item comes now.
    await openCellMenu(NEXT, 'Game');
    await chooseMenuItem('Place on this date…');
    const again = await screen.findByRole('dialog', { name: `Place Game on ${NEXT_LABEL}` });
    await waitFor(() => expect(within(again).getByRole('textbox', { name: 'Comes' }).value).toBe('After Review'));
    expectOwnerWords();
  });
});
