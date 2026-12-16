// harness.jsx — renders the planner (AgendaTable) over the in-memory fake
// server, for the journey tests. Clicks are counted as the document receives
// them; typing and Enter in the picker are not clicks (spec section 4).
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { Notifications, cleanNotifications } from '@mantine/notifications';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, onTestFinished, vi } from 'vitest';
import AgendaTable from '../AgendaTable.jsx';
import { createFakeServer } from './fakeServer.js';
import { AGENDA_PAGE_ROUTES, agendaPages } from '../../../portable/agendaRoutes.mjs';

/** Titles for invented content ids, served as the content catalog's info answers. */
export const TITLES = {
  'src:song/1': 'Morning Light',
  'src:song/2': 'Evening Song',
  'src:song/3': 'River Song',
  'src:song/9': 'Old Favourite',
  'src:episode/1': 'Episode One',
  'src:episode/2': 'Episode Two',
  'src:episode/3': 'Episode Three',
  'src:episode/4': 'Episode Four',
  'src:episode/5': 'Episode Five',
  'src:film/1': 'A Winter Film',
  'src:item/1': 'Item One',
  'src:item/7': 'Item Seven',
};

export function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

/** The texts the catalog has answered searches for, so a pick can wait for its own. */
const answeredSearches = new Set();

/** Search results for a typed query: the TITLES whose title contains it. */
function searchAnswer(url) {
  answeredSearches.add(url.searchParams.get('text') || '');
  const query = (url.searchParams.get('text') || '').toLowerCase();
  const items = Object.entries(TITLES)
    .filter(([, title]) => query && title.toLowerCase().includes(query))
    .map(([id, title]) => ({ id, title, source: id.split(':')[0], type: 'track' }));
  return { items };
}

/**
 * Answer the content catalog: info reads with TITLES, searches with the
 * matching TITLES (the batch search path, so EventSource is turned off).
 */
export function stubCatalog() {
  answeredSearches.clear();
  vi.stubGlobal('EventSource', undefined);
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) => {
    const url = new URL(String(request), location.origin);
    const match = url.pathname.match(/^\/api\/v1\/info\/([^/]+)\/(.*)$/);
    if (match) {
      const id = `${decodeURIComponent(match[1])}:${decodeURIComponent(match[2])}`;
      // Content a source no longer has (src:gone/…) answers not found.
      if (id.startsWith('src:gone/')) {
        return Response.json({ message: 'Not found' }, { status: 404 });
      }
      return Response.json({ title: TITLES[id] || 'Something else' });
    }
    if (url.pathname === '/api/v1/content/query/search') {
      return Response.json(searchAnswer(url));
    }
    return Response.json({ items: [] });
  });
}

/** A phone: the table's narrow layout. */
export function narrowScreen() {
  return vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query.includes('max-width: 700px'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

export function recordingLog() {
  const events = [];
  const record = (level) => (event, data) => events.push({ level, event, data });
  const log = { info: record('info'), warn: record('warn'), error: record('error'), debug: () => {} };
  return { events, log, names: () => events.map((entry) => entry.event) };
}

const SYSTEM_WORDS = /\b(draft|publish|plan|revision|snapshot|roster|occurrence|program|repeat|rotate)\w*/i;

/** The page's text as read: everything in the document but style and script. */
export function shownText() {
  const copy = document.body.cloneNode(true);
  copy.querySelectorAll('style, script').forEach((element) => element.remove());
  return copy.textContent;
}

/** What is on screen now has no system word, id, ISO date, content id or server message. */
export function expectOwnerWords({ also = [] } = {}) {
  const text = shownText();
  expect(text).not.toMatch(SYSTEM_WORDS);
  expect(text).not.toMatch(/\d{4}-\d\d-\d\d/);
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  // A content id: a source prefix and a colon straight into the id.
  expect(text).not.toMatch(/\b[a-z][a-z0-9-]*:[A-Za-z0-9]/);
  for (const phrase of also) {
    expect(text).not.toContain(phrase);
  }
}

/**
 * Clicks, counted where the page receives them: a capture-phase listener on
 * the document sees every click event from the moment the counter starts,
 * whoever dispatches it, so a click made outside `counter.click` still counts.
 */
export function clickCounter() {
  const counter = { count: 0 };
  const onClick = () => {
    counter.count += 1;
  };
  document.addEventListener('click', onClick, true);
  onTestFinished(() => document.removeEventListener('click', onClick, true));
  counter.click = async (element) => {
    fireEvent.click(element);
  };
  return counter;
}

export function renderPlanner({
  fixture, server, storage = memoryStorage(), log = recordingLog().log, path, editors,
} = {}) {
  const client = server || createFakeServer(fixture);
  // Toasts live in a module store: a test starts with none from the last.
  cleanNotifications();
  const seriesId = client.program().series_id;
  const entry = path || agendaPages.series(seriesId);
  const view = render(
    <MantineProvider env="test">
      <Notifications />
      <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route
            path={AGENDA_PAGE_ROUTES.series}
            element={<AgendaTable client={client} storage={storage} log={log} editors={editors} />}
          />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
  return { ...view, client, storage };
}

/* ---------- reading and driving the table ---------- */

export function columnKeys() {
  const headings = [...document.querySelectorAll('[data-column-heading]')];
  return headings.map((node) => node.getAttribute('data-column-heading'));
}

export function rowIndexOf(label) {
  const rows = [...document.querySelectorAll('.item-row')];
  return rows.findIndex((row) => within(row).queryByText(label, { selector: '.col-label *' }));
}

export function cellAt(date, label) {
  const index = rowIndexOf(label);
  return document.querySelectorAll(`[data-column="${date}"]`)[index];
}

export async function waitForTable() {
  await screen.findAllByTestId('column-heading');
}

export function searchInput(cell) {
  return within(cell).findByLabelText('Search content...');
}

/** Type a content id into an open cell and press Enter (not a click). */
export async function typeAndEnter(input, value) {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}

/** Tab out of an open cell (not a click): the next date on the row opens. */
/** Press Enter in an open cell: commits the highlighted result. */
export function enter(input) {
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}

export async function tab(input) {
  fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
}

/** The results listed under an open cell's search box. */
function shownOptions(input) {
  const listbox = document.getElementById(input.getAttribute('aria-controls'));
  return listbox ? [...listbox.querySelectorAll('[data-combobox-option]')] : [];
}

/**
 * Pick by keyboard (not a click): type part of a title, wait for it in the
 * results, and highlight it with the arrow keys.
 */
export async function pick(input, title) {
  fireEvent.change(input, { target: { value: title } });
  const shows = (option) => option.textContent.includes(title);
  await waitFor(() => {
    expect(answeredSearches.has(title)).toBe(true);
    expect(shownOptions(input).some(shows)).toBe(true);
  }, { timeout: 3000 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let press = 0; press < 10; press += 1) {
    const highlighted = shownOptions(input).find((option) => option.classList.contains('highlighted'));
    if (highlighted && shows(highlighted)) {
      return;
    }
    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Could not highlight "${title}" with the arrow keys`);
}

export function cardIn(cell) {
  return within(cell).findByRole('button', { name: /^Change / });
}

export async function cellShows(date, label, title) {
  await waitFor(() => expect(within(cellAt(date, label)).getByText(title)).toBeTruthy());
}

export { screen, waitFor, within, act, fireEvent };
