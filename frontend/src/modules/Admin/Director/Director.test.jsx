import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api }));
import Director from './Director.jsx';
import AdminNav from '../AdminNav.jsx';

const PATH = 'api/v1/admin/director';
const DEVICES = 'api/v1/admin/virtual-devices';
const moments = [
  { id: 'ordinary-day', title: 'An ordinary day with the family', who: { id: 'olive', name: 'Olive Oyl' }, open: '/home', next: 'Look around.' },
  { id: 'popeye-one-ride-short', title: 'Popeye is one ride short', who: { id: 'popeye', name: 'Popeye' }, open: '/fitness', next: 'Finish a ride.' },
];
const lastStart = (state, extra) => ({ id: 'one', moment: 'popeye-one-ride-short', title: 'Popeye is one ride short', state, startedAt: '2026-12-23T10:00:00.000Z', endedAt: null, ...extra });
const ready = lastStart('ready', { endedAt: '2026-12-23T10:02:00.000Z', next: 'Finish a ride. The code is 1.' });
const failed = (status, body, more) => Object.assign(new Error('no'), { status, body, ...more });
/** What the server would answer now. A function or an error for `status` and `start` too. */
let server;
beforeEach(() => {
  // A station without recording. tests/isolated/composition/directorRecording.test.jsx has one with it.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  server = { devices: { scenes: [], running: [] }, status: { current: null, last: null, take: null }, start: () => ({ current: null, last: lastStart('making'), take: null }) };
  api.mockReset().mockImplementation(async (path, data, method) => {
    // No address of a demo. DemoStationLink.test.jsx has a household with one.
    if (path === 'api/v1/admin/apps/demo-station/config') throw failed(404);
    if (path.startsWith(DEVICES)) { if (method === 'POST') server.devices = server.play(path.slice(DEVICES.length + 1), data); return server.devices; }
    if (path === `${PATH}/moments`) { if (server.moments) throw server.moments; return { moments }; }
    const answer = method === 'POST' ? server.start : server.status;
    const value = typeof answer === 'function' ? answer(data) : answer;
    if (value instanceof Error) throw value;
    if (method === 'POST') server.status = value;
    return value;
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Address() { const { pathname, search } = useLocation(); return <div data-testid="address">{pathname + search}</div>; }
const show = ({ auth = { data: {}, demo: true }, at = '/admin/director' } = {}) => render(<MantineProvider><MemoryRouter initialEntries={[at]}>
  <PublicAuthContext.Provider value={auth}><Address /><Routes><Route path="/admin/director" element={<Director />} /><Route path="*" element={null} /></Routes></PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
const now = () => within(screen.getByRole('status'));
const button = name => screen.getByRole('button', { name });
const posts = () => api.mock.calls.filter(([, , method]) => method === 'POST');
const tick = ms => act(() => vi.advanceTimersByTimeAsync(ms));

it('lists the moments in order, with the person\'s picture, what to do and where', async () => {
  show();
  const rows = within(await screen.findByRole('list', { name: 'Moments' })).getAllByRole('listitem');
  expect(rows.map(row => within(row).getByRole('heading').textContent)).toEqual(moments.map(({ title }, index) => `${index + 1}. ${title}`));
  expect(rows[1].textContent).toContain('With Popeye, on /fitness');
  expect(rows[1].textContent).toContain('Finish a ride.');
  expect(rows[1].querySelector('img').getAttribute('src')).toContain('/static/img/users/popeye');
  expect(now().getByRole('heading', { name: 'Nothing started yet' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Do it again/ })).toBeNull();
});

it('says what is lost and what stays before it starts anything', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Start: Popeye is one ride short' }));
  const dialog = await screen.findByRole('dialog', { name: 'Start “Popeye is one ride short”?' });
  expect(dialog.textContent).toMatch(/Gone: everything people added or changed since the last start/);
  expect(dialog.textContent).toMatch(/Kept: the sign-in .* films and pictures/);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(posts()).toEqual([]);
});

it('offers the moment a link names, and starts nothing by itself', async () => {
  show({ at: '/admin/director?moment=popeye-one-ride-short' });
  const dialog = await screen.findByRole('dialog', { name: 'Start “Popeye is one ride short”?' });
  expect(posts()).toEqual([]);
  expect(screen.getByTestId('address').textContent).toBe('/admin/director');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(posts()).toEqual([[`${PATH}/start`, { moment: 'popeye-one-ride-short' }, 'POST']]));
});

it('says so when a link names a moment that is not there', async () => {
  show({ at: '/admin/director?moment=gone' });
  expect((await screen.findByRole('alert')).textContent).toContain('no moment called “gone”');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('copies the link to a moment', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Copy the link to “Popeye is one ride short”' }));
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/admin/director?moment=popeye-one-ride-short`);
  expect(await screen.findByRole('button', { name: 'Link copied: “Popeye is one ride short”' })).toBeTruthy();
});

it('follows a start through the restart and brings the person to the result', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Start: Popeye is one ride short' }));
  const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fireEvent.click(confirm);
  await tick(100);
  expect(posts()).toEqual([[`${PATH}/start`, { moment: 'popeye-one-ride-short' }, 'POST']]);
  expect(now().getByRole('heading', { name: 'Making “Popeye is one ride short”' })).toBeTruthy();
  expect(screen.getByTestId('address').textContent).toBe('/admin/director?start=one');
  for (const { title } of moments) expect(button(`Start: ${title}`)).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(button('Start: An ordinary day with the family'));
  expect(screen.queryByRole('dialog', { name: /ordinary day/ })).toBeNull();

  server.status = failed(undefined, undefined, { transient: true });
  await tick(2100);
  expect(now().getByRole('heading', { name: 'Restarting the demo' })).toBeTruthy();
  server.status = { current: 'popeye-one-ride-short', last: ready, take: null };
  await tick(2100);
  expect(document.activeElement).toBe(now().getByRole('heading', { name: '“Popeye is one ride short” is ready' }));
  expect(screen.getByTestId('address').textContent).toBe('/admin/director');
  expect(now().getByText('Finish a ride. The code is 1.')).toBeTruthy();
  expect(now().getByRole('link', { name: 'Open /fitness in a new tab' })).toHaveAttribute('href', '/fitness');
  expect(button('Do it again: Popeye is one ride short')).not.toHaveAttribute('aria-disabled');
  expect(button('Start: An ordinary day with the family')).toBeTruthy();
});

it('picks the start up again after the page reloaded', async () => {
  server.status = { current: 'popeye-one-ride-short', last: lastStart('restarting'), take: null };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  show({ at: '/admin/director?start=one' });
  await tick(100);
  expect(now().getByRole('heading', { name: 'Restarting the demo' })).toBeTruthy();
  server.status = { current: 'popeye-one-ride-short', last: ready, take: null };
  await tick(2100);
  expect(document.activeElement.textContent).toBe('“Popeye is one ride short” is ready');
});

it('gives the command\'s own reason when a start was called off', async () => {
  server.status = { current: 'ordinary-day', last: lastStart('off', { reason: 'It needs ffmpeg, which is not installed.' }), take: null };
  show();
  expect(await screen.findByRole('heading', { name: '“Popeye is one ride short” was not started' })).toBeTruthy();
  expect(now().getByText(/The demo is as it was/)).toBeTruthy();
  expect(now().getByText('It needs ffmpeg, which is not installed.')).toBeTruthy();
  // The household is still the one from before.
  expect(button('Do it again: An ordinary day with the family')).toBeTruthy();
  expect(button('Start: Popeye is one ride short')).not.toHaveAttribute('aria-disabled');
});

it('shows a second person the start that is in progress', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Start: An ordinary day with the family' }));
  server.start = () => failed(409, { code: 'start_in_progress', error: 'Another start is in progress.' });
  server.status = { current: null, last: lastStart('making'), take: null };
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }));
  expect(await screen.findByRole('heading', { name: 'Making “Popeye is one ride short”' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Another start is in progress.');
});

it('starts nothing during a recording take and says why', async () => {
  server.status = { current: null, last: null, take: { state: 'recording', open: true } };
  show();
  const start = await screen.findByRole('button', { name: 'Start: Popeye is one ride short' });
  expect(start).toHaveAttribute('aria-disabled', 'true');
  expect(document.getElementById(start.getAttribute('aria-describedby')).textContent).toMatch(/A recording is running.*Nothing can be started until it has ended/);
  expect(screen.queryByRole('button', { name: /end|record/i })).toBeNull();
  cleanup();
  server.status = { current: null, last: null, take: { state: 'ended', open: false } };
  show();
  expect(await screen.findByRole('button', { name: 'Start: Popeye is one ride short' })).not.toHaveAttribute('aria-disabled');
  expect(screen.getByText('The last recording has ended')).toBeTruthy();
});

it('is no page, and no menu entry, in an ordinary household', async () => {
  show({ auth: { data: {}, demo: false } });
  await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/admin/content/lists/menus'));
  expect(api.mock.calls.map(([path]) => path)).toEqual(['api/v1/admin/apps/demo-station/config']);
  cleanup();
  // The household could not be read yet, so the server's answer decides.
  server.moments = failed(404);
  server.status = failed(404);
  show({ auth: { data: null, demo: false } });
  await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/admin/content/lists/menus'));
  cleanup();
  for (const demo of [false, true]) {
    render(<MantineProvider><MemoryRouter><PublicAuthContext.Provider value={{ data: {}, demo }}><AdminNav opened={false} /></PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
    expect(Boolean(screen.queryByRole('link', { name: 'Director' }))).toBe(demo);
    cleanup();
  }
});

const race = {
  id: 'family-race', name: 'The family race', summary: 'Two bikes', moment: 'popeye-one-ride-short', ends: 'Somebody won.', played: false,
  pages: [{ on: 'The gym screen', open: '/fitness' }, { on: 'Robin\'s tablet', open: '/app/bank/robin' }],
  cues: [{ do: 'They sit down.', press: 'They get on' }, { do: 'Wait for the light.', press: 'They race' }],
  devices: [{ id: 'bike', name: 'The Spinach Cycle', connected: true }],
};
const sceneRow = () => within(screen.getByRole('listitem', { name: 'The family race' }));
const withScene = (change = {}) => {
  let cue = null;
  let begun = false;
  const state = () => ({ scenes: [{ ...race, ...change, played: change.played || begun }], running: cue === null ? [] : [{ id: 'run-1', scene: race.id, cue }] });
  server.devices = state();
  server.play = (what, body) => { begun = true; cue = what === 'run' ? 0 : what === 'stop' ? null : body.cue + 1; return state(); };
};

it('sets a scene: opens its pages, puts the demo at its moment, and is ready only when both are true', async () => {
  withScene();
  const open = vi.spyOn(window, 'open').mockImplementation((url) => (url === '/fitness' ? {} : null));
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Set the scene: The family race' }));
  const dialog = await screen.findByRole('dialog', { name: 'Set “The family race”?' });
  expect(dialog.textContent).toMatch(/Gone: everything/);
  expect(open).not.toHaveBeenCalled();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set the scene' }));
  await tick(100);
  expect(open.mock.calls.map(([url]) => url)).toEqual(['/fitness', '/app/bank/robin']);
  expect(posts()).toEqual([[`${PATH}/start`, { moment: race.moment }, 'POST']]);
  expect(screen.getByTestId('address').textContent).toBe('/admin/director?start=one&scene=family-race');
  expect(sceneRow().getByText(/is being put at/)).toBeTruthy();
  expect(sceneRow().queryByRole('button', { name: 'Begin' })).toBeNull();

  server.status = { current: race.moment, last: ready, take: null };
  await tick(2100);
  expect(sceneRow().getByRole('status').textContent).toBe('Ready');
  expect(sceneRow().getByText(/held back some windows/)).toBeTruthy();
  expect(sceneRow().getByRole('link', { name: 'Open Robin\'s tablet' })).toHaveAttribute('href', '/app/bank/robin');
  expect(document.activeElement.textContent).toBe('The family race');
  expect(screen.getByTestId('address').textContent).toBe('/admin/director?scene=family-race');
  open.mockRestore();
});

it('is not ready while a device is not listened to, or once it was played', async () => {
  server.status = { current: race.moment, last: ready, take: null };
  withScene({ devices: [{ id: 'tv', name: 'Living-room TV', connected: false }] });
  show({ at: '/admin/director?scene=family-race' });
  expect((await screen.findByText('Not ready yet')).textContent).toBeTruthy();
  expect(sceneRow().getByText(/Nothing listens yet to: Living-room TV/)).toBeTruthy();
  expect(button('Begin')).toBeDisabled();
  cleanup();
  withScene({ played: true });
  show({ at: '/admin/director?scene=family-race' });
  expect(await screen.findByText(/was played already/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Begin' })).toBeNull();
  fireEvent.click(button('Again from the top'));
  expect(await screen.findByRole('dialog', { name: 'Set “The family race”?' })).toBeTruthy();
});

it('plays the steps one press at a time, to the end or until it is stopped', async () => {
  server.status = { current: race.moment, last: ready, take: null };
  withScene();
  show({ at: '/admin/director?scene=family-race' });
  fireEvent.click(await screen.findByRole('button', { name: 'Begin' }));
  expect(await sceneRow().findByText('They sit down.')).toBeTruthy();
  fireEvent.click(button('Next: They get on'));
  expect(await sceneRow().findByText('Step 2 of 2')).toBeTruthy();
  fireEvent.click(button('Next: They race'));
  expect(await sceneRow().findByText('Somebody won.')).toBeTruthy();
  expect(posts().map(([path, body]) => [path.split('/').pop(), body.scene ?? body.cue])).toEqual([['run', 'family-race'], ['next', 0], ['next', 1]]);
  expect(button('Again from the top')).toBeTruthy();
  fireEvent.click(button('Stop'));
  expect(await sceneRow().findByText(/was played already/)).toBeTruthy();
});

it('cannot be put at another moment during a film take, and says what the take does not show', async () => {
  server.status = { current: 'ordinary-day', last: null, take: { state: 'recording', open: true } };
  withScene();
  show();
  expect(await screen.findByRole('button', { name: 'Set the scene: The family race' })).toBeDisabled();
  expect(screen.getByText(/its own collector only/)).toBeTruthy();
});
