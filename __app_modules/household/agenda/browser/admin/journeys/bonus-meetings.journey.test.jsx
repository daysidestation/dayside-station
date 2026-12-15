// Journey: a bonus meeting (Phase 9), offered once the household can add one
// (the table says `bonusMeetings`). "Add a meeting…" on any day, as a copy of
// the next meeting or empty; a meeting on a meeting date is a second column
// for that date; a bonus is cancelled and brought back, titled, and given
// something of its own. Without `bonusMeetings` none of it is offered.
import { describe, expect, it, vi } from 'vitest';
import {
  cellAt, columnKeys, expectOwnerWords, fireEvent, renderPlanner, screen, waitFor, waitForTable, within,
} from './harness.jsx';
import { eveningSeries } from './fixtures.js';
import { useJourneySetup } from './journeySetup.js';

vi.mock('../../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

useJourneySetup();

const WEDNESDAY = '2026-01-07';
const WEDNESDAY_BONUS = `series-a/${WEDNESDAY}`;
const NEXT = '2026-01-11';
const NEXT_BONUS = `series-a/${NEXT}-1`;

function withBonusMeetings() {
  return { ...eveningSeries(), bonusMeetings: true };
}

function sent(server, kind) {
  return server.requests.filter(([name]) => name === kind).map(([, body]) => body);
}

async function chooseMenuItem(name) {
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

/** "Add a meeting…" from the table's ⋮: a day, and what it starts with. */
async function addMeeting({ day, empty = false }) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  await chooseMenuItem('Add a meeting…');
  const dialog = await screen.findByRole('dialog', { name: 'Add a meeting' });
  fireEvent.click(within(dialog).getByRole('button', { name: day }));
  if (empty) {
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Empty' }));
  }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
}

const heading = (key) => document.querySelector(`[data-column-heading="${key}"]`);

describe('a bonus meeting', () => {
  it('is added on another day as a copy of the next meeting: its own column between the dates', async () => {
    const { client } = renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    await addMeeting({ day: '7 January 2026' });
    await waitFor(() => expect(sent(client, 'addMeeting')).toEqual([{ op_id: expect.any(String), date: WEDNESDAY, basis: 'template' }]));
    await waitFor(() => expect(columnKeys()).toContain(WEDNESDAY_BONUS));
    const keys = columnKeys();
    expect(keys.indexOf(WEDNESDAY_BONUS)).toBe(keys.indexOf(NEXT) - 1);
    expect(heading(WEDNESDAY_BONUS).textContent).toContain('Wed, Jan 7');
    expect(heading(WEDNESDAY_BONUS).textContent).toContain('Extra meeting');
    // A copy of the next meeting, shown as the planner's cells, which change only as the bonus's own.
    expect(cellAt(WEDNESDAY_BONUS, 'Review').textContent).toBe(cellAt(NEXT, 'Review').textContent);
    expect(within(cellAt(WEDNESDAY_BONUS, 'Review')).queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Added a meeting on Wed, Jan 7')).toBeTruthy();
    expectOwnerWords();
  });

  it('on a meeting date is a second column for that date, keyed apart', async () => {
    const { client } = renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    await addMeeting({ day: '11 January 2026', empty: true });
    await waitFor(() => expect(sent(client, 'addMeeting')[0]).toMatchObject({ date: NEXT, basis: 'empty' }));
    await waitFor(() => expect(columnKeys()).toContain(NEXT_BONUS));
    const keys = columnKeys();
    expect(keys.indexOf(NEXT_BONUS)).toBe(keys.indexOf(NEXT) + 1);
    expect(new Set(keys).size).toBe(keys.length);
    // Empty: nothing of the planner's rows on it.
    expect(cellAt(NEXT_BONUS, 'Review').textContent).toBe('');
  });

  it('is cancelled from its menu and brought back, as its own commands', async () => {
    const { client } = renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    await addMeeting({ day: '7 January 2026' });
    await waitFor(() => expect(heading(WEDNESDAY_BONUS)).toBeTruthy());
    fireEvent.click(within(heading(WEDNESDAY_BONUS)).getByRole('button', { name: 'More for Wed, Jan 7' }));
    await chooseMenuItem('Cancel this meeting');
    await waitFor(() => expect(sent(client, 'dateCommands').at(-1).commands).toEqual([{ aggregate: WEDNESDAY_BONUS, type: 'skip' }]));
    await waitFor(() => expect(within(heading(WEDNESDAY_BONUS)).getByRole('button', { name: 'Restore Wed, Jan 7' })).toBeTruthy());
    expect(screen.getByText('Cancelled the meeting on Wed, Jan 7')).toBeTruthy();
    fireEvent.click(within(heading(WEDNESDAY_BONUS)).getByRole('button', { name: 'Restore Wed, Jan 7' }));
    await waitFor(() => expect(sent(client, 'dateCommands').at(-1).commands).toEqual([{ aggregate: WEDNESDAY_BONUS, type: 'unskip' }]));
    await waitFor(() => expect(heading(WEDNESDAY_BONUS).textContent).toContain('Extra meeting'));
    expectOwnerWords();
  });

  it('takes a title and something of its own', async () => {
    const { client } = renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    await addMeeting({ day: '7 January 2026', empty: true });
    await waitFor(() => expect(heading(WEDNESDAY_BONUS)).toBeTruthy());
    fireEvent.click(within(heading(WEDNESDAY_BONUS)).getByRole('button', { name: 'More for Wed, Jan 7' }));
    await chooseMenuItem('Title…');
    const dialog = await screen.findByRole('dialog', { name: 'Title for Wed, Jan 7' });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Film night' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent(client, 'dateCommands').at(-1).commands).toEqual([{ aggregate: WEDNESDAY_BONUS, type: 'setTitle', value: 'Film night' }]));
    await waitFor(() => expect(heading(WEDNESDAY_BONUS).textContent).toContain('Film night'));
    expectOwnerWords();
  });

  it('a meeting date takes a title of its own too', async () => {
    const { client } = renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'More for Sun, Jan 11' }));
    await chooseMenuItem('Title…');
    const dialog = await screen.findByRole('dialog', { name: 'Title for Sun, Jan 11' });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Grandparents visit' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent(client, 'dateCommands').at(-1).commands).toEqual([{ aggregate: `series-a/${NEXT}`, type: 'setTitle', value: 'Grandparents visit' }]));
    await waitFor(() => expect(heading(NEXT).textContent).toContain('Grandparents visit'));
  });

  it('is not offered until the household can add one', async () => {
    renderPlanner({ fixture: { ...eveningSeries(), dateChanges: true } });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await screen.findByRole('menuitem', { name: 'Meeting day…' });
    expect(screen.queryByRole('menuitem', { name: 'Add a meeting…' })).toBeNull();
  });

  it('offers every day alike: no day of the week is marked as a weekend', async () => {
    renderPlanner({ fixture: withBonusMeetings() });
    await waitForTable();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await chooseMenuItem('Add a meeting…');
    const dialog = await screen.findByRole('dialog', { name: 'Add a meeting' });
    expect(within(dialog).getByRole('button', { name: '11 January 2026' }).hasAttribute('data-weekend')).toBe(false);
  });
});
