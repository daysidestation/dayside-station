// Every surface of the planner speaks the household's words: no system word,
// id, ISO date, content id or server message, on the table at rest and on
// each menu, modal and toast it opens.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cardIn, cellAt, clickCounter, enter, expectOwnerWords, fireEvent, memoryStorage, pick, renderPlanner,
  screen, searchInput, stubCatalog, waitFor, waitForTable, within,
} from './harness.jsx';
import { createFakeServer } from './fakeServer.js';
import { eveningSeries } from './fixtures.js';
import { outboxKey } from '../programOutbox.js';
import { createParameterEditorRegistry } from '../../../../../../frontend/src/composition/participants/ParameterEditor.js';

// The test runner loads @mantine/dates outside the aliased @mantine/core, so
// its calendar cannot find the provider here (as in DateColumnHeader.test).
vi.mock('@mantine/dates', () => ({ DatePicker: () => <div>Calendar</div> }));
vi.mock('@mantine/dates/styles.css', () => ({}));

beforeEach(() => {
  stubCatalog();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const consumer = { id: 'games', version: 1 };
const editors = createParameterEditorRegistry([{
  itemType: consumer,
  Panel: ({ participants }) => <div>Playing: {participants.map((person) => person.display.name).join(', ')}</div>,
  defaultSettings: () => ({}),
  remapParticipantKeys: ({ settings }) => settings,
  parametersOf: () => ({ item: {}, perParticipant: {} }),
}]);

function plannerServer() {
  const fixture = eveningSeries();
  const people = [
    { person: { kind: 'user', id: 'person-1' }, display: { name: 'Person One', avatar: null } },
    { person: { kind: 'guest', id: 'visitor-1' }, display: { name: 'Grandma Rose', avatar: null } },
  ];
  const server = createFakeServer({ ...fixture, people });
  server.describe = async (target) => {
    const isGame = target.value === 'gratitude';
    return { document: isGame ? { consumer, editorKey: 'games', selectorSupport: ['all', 'explicit'] } : null };
  };
  // Another device set the value this change replaced.
  const commands = server.commands;
  server.commands = async (...args) => {
    const answer = await commands(...args);
    const [first] = answer.document.applied;
    const overwrote = first ? [{ op_id: first, value: 'src:song/1' }] : [];
    return { ...answer, document: { ...answer.document, overwrote } };
  };
  return server;
}

function restoredStorage() {
  const storage = memoryStorage();
  const queued = [{
    command: { op_id: 'op-left', type: 'set-cell', row: 'opening', date: '2026-01-18', value: { input: 'src:song/3' } },
    queuedAt: Date.parse('2026-01-04T13:27:00Z'),
  }];
  storage.setItem(outboxKey('series-a'), JSON.stringify(queued));
  return storage;
}

async function closeDialog() {
  const dialog = screen.getByRole('dialog');
  fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('the household\'s words everywhere', () => {
  it('on toasts, menus, modals and the header', async () => {
    renderPlanner({ server: plannerServer(), storage: restoredStorage(), editors });
    await waitForTable();
    expect(await screen.findByText(/Restored 1 change from/)).toBeTruthy();
    expectOwnerWords();

    // A change: its Undo toast, and the toast for the value it replaced.
    const clicks = clickCounter();
    await clicks.click(await cardIn(cellAt('2026-01-11', 'Opening song')));
    const input = await searchInput(cellAt('2026-01-11', 'Opening song'));
    await pick(input, 'Evening Song');
    enter(input);
    expect(await screen.findByText(/set on another device/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Undo' }).length).toBeGreaterThan(0);
    expectOwnerWords();

    // A row's ⋮.
    const gameRow = cellAt('2026-01-04', 'Game').closest('.item-row');
    await clicks.click(within(gameRow).getByRole('button', { name: /Actions for Game/ }));
    expect(await screen.findByRole('menuitem', { name: 'This week only' })).toBeTruthy();
    expectOwnerWords();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // A date's ⋮, and holding it on another day.
    await clicks.click(screen.getAllByRole('button', { name: /^More for / })[0]);
    expect(await screen.findByRole('menuitem', { name: /Hold on another day/ })).toBeTruthy();
    expectOwnerWords();
    await clicks.click(screen.getByRole('menuitem', { name: /Hold on another day/ }));
    await screen.findByRole('dialog');
    expectOwnerWords();
    await closeDialog();

    // The parameters modal: Over time and Players.
    await waitFor(() => expect(within(gameRow).getByRole('button', { name: /Parameters for Game/ })).toBeTruthy());
    await clicks.click(within(gameRow).getByRole('button', { name: /Parameters for Game/ }));
    await screen.findByRole('region', { name: 'Players' });
    expectOwnerWords();
    await closeDialog();

    // Changes this week.
    await clicks.click(screen.getAllByRole('button', { name: /^More for / })[0]);
    await clicks.click(await screen.findByRole('menuitem', { name: 'Changes this week' }));
    await screen.findByRole('dialog');
    expectOwnerWords();
  });
});
