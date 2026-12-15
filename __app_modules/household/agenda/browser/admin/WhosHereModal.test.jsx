import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderPlanner, waitForTable } from './journeys/harness.jsx';
import { createFakeServer } from './journeys/fakeServer.js';
import { eveningSeries } from './journeys/fixtures.js';
import { sentCommands, useJourneySetup } from './journeys/journeySetup.js';

vi.mock('../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

useJourneySetup();

const TONIGHT = '2026-01-04';
const directory = () => [
  { person: { kind: 'user', id: 'person-1' }, display: { name: 'Person One', avatar: null }, active: true },
  { person: { kind: 'user', id: 'person-2' }, display: { name: 'Person Two', avatar: null }, active: true },
  { person: { kind: 'guest', id: 'visitor-1' }, display: { name: 'Visitor Rose', avatar: null }, active: true },
  { person: { kind: 'guest', id: 'visitor-2' }, display: { name: 'Old Visitor', avatar: null }, active: false },
];

function plannerWith(programChange = (program) => program) {
  const fixture = eveningSeries();
  const server = createFakeServer({ ...fixture, program: programChange(fixture.program), people: directory() });
  renderPlanner({ server });
  return server;
}

async function openWhosHere() {
  await waitForTable();
  fireEvent.click(screen.getAllByRole('button', { name: 'More for Tonight' })[0]);
  fireEvent.click(await screen.findByRole('menuitem', { name: "Who's here…" }));
  return screen.findByRole('dialog');
}

function personLine(dialog, name) {
  return within(dialog).getAllByTestId('whos-here-person').find((line) => line.textContent.includes(name));
}

async function search(dialog, text) {
  const input = within(dialog).getByLabelText('Add someone');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
}

async function featuredTonight(server) {
  const { document } = await server.table('series-a', {});
  const column = document.columns.find((entry) => entry.date === TONIGHT);
  return column.rows.find((entry) => entry.rowId === 'featured').item.input;
}

describe("Who's here", () => {
  it('lists the people here on the date, by name', async () => {
    plannerWith();
    const dialog = await openWhosHere();
    expect(within(dialog).getByText("Who's here · Tonight")).toBeTruthy();
    const names = within(dialog).getAllByTestId('whos-here-person').map((line) => line.textContent);
    expect(names).toEqual([expect.stringContaining('Person One'), expect.stringContaining('Person Two')]);
  });

  it('"Away this week" leaves someone out for the date, and their turn passes to the next', async () => {
    const server = plannerWith();
    expect(await featuredTonight(server)).toBe('app:bank/person-1');
    const dialog = await openWhosHere();
    fireEvent.click(within(personLine(dialog, 'Person One')).getByRole('button', { name: 'Away this week: Person One' }));
    await waitFor(() => expect(sentCommands(server)).toEqual([expect.objectContaining({
      type: 'set-away', person: { kind: 'user', id: 'person-1' }, date: TONIGHT, away: true,
    })]));
    expect(await featuredTonight(server)).toBe('app:bank/person-2');
    const back = await within(personLine(dialog, 'Person One')).findByRole('button', { name: 'Back this week: Person One' });
    fireEvent.click(back);
    await waitFor(() => expect(sentCommands(server)[1]).toEqual(expect.objectContaining({
      type: 'set-away', date: TONIGHT, away: false,
    })));
    expect(server.program().people[0].away).toBeUndefined();
    expect(await screen.findByText('Person One back tonight')).toBeTruthy();
  });

  it('an undo that met a later change to the person says so, never "another device"', async () => {
    const server = plannerWith();
    const undo = server.undo;
    server.undo = async (...args) => {
      const answer = await undo(...args);
      const record = { person: { kind: 'user', id: 'person-1' }, date: TONIGHT, list: 'away', member: false };
      answer.document.overwrote = [{ op_id: args[2], value: [record] }];
      return answer;
    };
    const dialog = await openWhosHere();
    fireEvent.click(within(personLine(dialog, 'Person One')).getByRole('button', { name: 'Away this week: Person One' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo', hidden: true }));
    expect(await screen.findByText('Person One was changed again since')).toBeTruthy();
    expect(screen.queryByText(/another device/)).toBeNull();
  });

  it('adds someone from the directory for the date, never an archived guest', async () => {
    const server = plannerWith();
    const dialog = await openWhosHere();
    await search(dialog, 'Visitor');
    expect(within(dialog).queryByText('Old Visitor')).toBeNull();
    fireEvent.click(await within(dialog).findByText('Visitor Rose'));
    await waitFor(() => expect(sentCommands(server)).toEqual([expect.objectContaining({
      type: 'add-person', person: { kind: 'guest', id: 'visitor-1' }, date: TONIGHT, id: expect.any(String),
    })]));
    const added = sentCommands(server)[0];
    expect(['p1', 'p2']).not.toContain(added.id);
    await waitFor(() => expect(personLine(dialog, 'Visitor Rose')).toBeTruthy());
    // The open modal hides the table from the accessibility tree.
    expect(screen.getByRole('button', { name: "Who's here on Tonight: 1 guest", hidden: true })).toBeTruthy();
  });

  it('adds a typed name nobody has as a new guest, then brings them for the date', async () => {
    const server = plannerWith();
    const dialog = await openWhosHere();
    await search(dialog, 'Grandpa Joe');
    fireEvent.click(await within(dialog).findByText('Add "Grandpa Joe" as a guest'));
    await waitFor(() => expect(sentCommands(server)).toHaveLength(1));
    const created = server.requests.find(([kind]) => kind === 'createGuest')[1];
    expect(created).toEqual({ name: 'Grandpa Joe' });
    expect(sentCommands(server)[0]).toEqual(expect.objectContaining({
      type: 'add-person', person: { kind: 'guest', id: 'grandpa-joe' }, date: TONIGHT,
    }));
    await waitFor(() => expect(personLine(dialog, 'Grandpa Joe')).toBeTruthy());
  });

  it('a new guest whose name the directory gives to someone already here is a different guest, numbered', async () => {
    // Tonight's list has guest grandpa-joe, whom this planner's directory does not show yet.
    const server = plannerWith((program) => ({
      ...program,
      people: [...program.people, { id: 'g1', person: { kind: 'guest', id: 'grandpa-joe' }, on: [TONIGHT] }],
    }));
    const dialog = await openWhosHere();
    await search(dialog, 'Grandpa Joe');
    fireEvent.click(await within(dialog).findByText('Add "Grandpa Joe" as a guest'));
    await waitFor(() => expect(sentCommands(server)).toHaveLength(1));
    expect(server.requests.filter(([kind]) => kind === 'createGuest').map(([, guest]) => guest)).toEqual([{ name: 'Grandpa Joe' }, { name: 'Grandpa Joe 2' }]);
    expect(sentCommands(server)[0]).toEqual(expect.objectContaining({ type: 'add-person', person: { kind: 'guest', id: 'grandpa-joe-2' } }));
  });

  it('offers no new guest for a name already in the directory', async () => {
    plannerWith();
    const dialog = await openWhosHere();
    await search(dialog, 'visitor rose');
    expect(await within(dialog).findByText('Visitor Rose')).toBeTruthy();
    expect(within(dialog).queryByText(/as a guest/)).toBeNull();
  });

  it('says so when the new guest could not be added', async () => {
    const server = plannerWith();
    server.createGuest = async () => {
      throw Object.assign(new Error('nope'), { status: 500 });
    };
    const dialog = await openWhosHere();
    await search(dialog, 'Grandpa Joe');
    fireEvent.click(await within(dialog).findByText('Add "Grandpa Joe" as a guest'));
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', "Couldn't add Grandpa Joe. Try again.");
    expect(sentCommands(server)).toEqual([]);
    expect(within(dialog).getByLabelText('Add someone').value).toBe('Grandpa Joe');
  });

  it('a guest whose create landed though the answer was lost is found and added, once', async () => {
    const server = plannerWith();
    const create = server.createGuest;
    const sent = [];
    server.createGuest = async (guest) => {
      sent.push(guest);
      await create(guest);
      throw Object.assign(new Error('Gateway timeout'), { status: 504 });
    };
    const dialog = await openWhosHere();
    await search(dialog, 'Grandpa Joe');
    fireEvent.click(await within(dialog).findByText('Add "Grandpa Joe" as a guest'));
    await waitFor(() => expect(sentCommands(server)).toEqual([expect.objectContaining({
      type: 'add-person', person: { kind: 'guest', id: 'grandpa-joe' },
    })]));
    expect(sent).toEqual([{ name: 'Grandpa Joe' }]);
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('retries a create refused as stale once, by name, never minting an id', async () => {
    const server = plannerWith();
    const create = server.createGuest;
    const sent = [];
    server.createGuest = async (guest) => {
      sent.push(guest);
      if (sent.length === 1) {
        throw Object.assign(new Error('stale'), { status: 409, code: 'revision_conflict' });
      }
      return create(guest);
    };
    const dialog = await openWhosHere();
    await search(dialog, 'Grandpa Joe');
    fireEvent.click(await within(dialog).findByText('Add "Grandpa Joe" as a guest'));
    await waitFor(() => expect(sentCommands(server)).toHaveLength(1));
    expect(sent).toEqual([{ name: 'Grandpa Joe' }, { name: 'Grandpa Joe' }]);
    expect(sentCommands(server)[0].person).toEqual({ kind: 'guest', id: 'grandpa-joe' });
  });

  it('offers no new guest for an archived guest\'s name, and says they are archived', async () => {
    plannerWith();
    const dialog = await openWhosHere();
    await search(dialog, 'old visitor');
    expect(await within(dialog).findByText('old visitor is an archived guest')).toBeTruthy();
    expect(within(dialog).queryByText(/as a guest/)).toBeNull();
  });

  it('offers no new guest for the name of someone already here', async () => {
    plannerWith();
    const dialog = await openWhosHere();
    await search(dialog, 'Person Two');
    expect(await within(dialog).findByText('Person Two is already here')).toBeTruthy();
    expect(within(dialog).queryByText(/as a guest/)).toBeNull();
  });

  it('"Not coming" takes a one-date guest off the date', async () => {
    const server = plannerWith((program) => ({
      ...program,
      people: [...program.people, { id: 'g1', person: { kind: 'guest', id: 'visitor-1' }, on: [TONIGHT] }],
    }));
    const dialog = await openWhosHere();
    fireEvent.click(within(personLine(dialog, 'Visitor Rose')).getByRole('button', { name: 'Not coming: Visitor Rose' }));
    await waitFor(() => expect(sentCommands(server)).toEqual([expect.objectContaining({
      type: 'remove-person', person: { kind: 'guest', id: 'visitor-1' }, date: TONIGHT,
    })]));
    await waitFor(() => expect(personLine(dialog, 'Visitor Rose')).toBeUndefined());
    expect(await screen.findByText('Took Visitor Rose off tonight')).toBeTruthy();
    expect(server.program().people.map((entry) => entry.id)).toEqual(['p1', 'p2']);
  });

  it('a week with someone away shows it in the date heading', async () => {
    plannerWith((program) => ({
      ...program,
      people: [{ ...program.people[0], away: [TONIGHT] }, program.people[1]],
    }));
    await waitForTable();
    expect(await screen.findByRole('button', { name: "Who's here on Tonight: 1 away" })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /Who's here on / })).toHaveLength(1);
  });
});
