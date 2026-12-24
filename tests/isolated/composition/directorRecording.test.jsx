// The Director's recording section in front of the real recording server: its
// synthetic mode, simulated receivers, one station on a random port.
import http from 'node:http';
import { transferableAbortController } from 'node:util';
import React from 'react';
import express from 'express';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Director from '#frontend/modules/Admin/Director/Director.jsx';
import { PublicAuthContext } from '#frontend/modules/Auth/PublicAuthContext.jsx';
import { DemoDirector } from '#apps/admin/DemoDirector.mjs';
import { createAdminDirectorRouter } from '#api/v1/routers/admin/director.mjs';
import { createRecordingStation } from '../../../__app_modules/wellness/recording/server/composition-station.mjs';
import { simulatedStudio } from '../../_lib/recording/simulatedStudio.mjs';

vi.setConfig({ testTimeout: 60_000 });
const MOMENT = { id: 'popeye-one-ride-short', title: 'Popeye is one ride short', who: 'popeye', open: '/fitness', next: 'Finish a ride.' };
const cleanups = [];
/** Everything the page asked for, and what came back. */
let traffic; let output;

beforeEach(() => {
  traffic = [];
  output = [];
  // The station runs in this process and hands its signals to Node, which takes only its own kind.
  const native = transferableAbortController();
  vi.stubGlobal('AbortController', native.constructor);
  vi.stubGlobal('AbortSignal', native.signal.constructor);
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) vi.spyOn(console, level).mockImplementation((...args) => { output.push(args); });
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const undo of cleanups.splice(0).reverse()) await undo();
});

/** The test's browser refuses other origins, so requests go out through Node. */
const wire = (url, { method = 'GET', headers, body } = {}) => new Promise((resolve, reject) => {
  const sending = http.request(url, { method, headers, agent: false }, async answer => {
    const parts = [];
    for await (const part of answer) parts.push(part);
    resolve({ status: answer.statusCode, text: Buffer.concat(parts).toString('utf8') });
  });
  sending.on('error', reject);
  sending.end(body);
});
const json = text => { try { return JSON.parse(text); } catch { return null; } };

/** One household with a Director. `recording: false` is a station that nobody set up for filming. */
async function household({ recording = true, change } = {}) {
  const studio = recording ? await simulatedStudio(cleanups) : null;
  if (change) await studio.publish(change);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const person = { admin: true };
  const checkAuthority = async () => ({ allowed: person.admin });
  const home = { studio, logger, person, down: false };
  home.start = async () => {
    home.station = createRecordingStation({ config: studio?.config, householdId: 'home', checkAuthority, logger, nameOf: () => 'Popeye' });
    if (home.station) { cleanups.push(home.station.close); await home.station.start(); }
  };
  await home.start();
  const moments = { list: async () => [MOMENT], progress: async () => ({ current: MOMENT.id, last: null }), start: vi.fn(async () => true) };
  const director = createAdminDirectorRouter({ checkAuthority,
    director: new DemoDirector({ moments, nameOf: () => 'Popeye', readTake: async () => (home.station ? home.station.readTake() : null), logger }) });
  const app = express().use(express.json())
    .use((req, _res, next) => { req.user = { sub: 'olive', sid: 'session' }; req.householdId = 'home'; next(); })
    .use('/api/v1/admin/director', director)
    .use('/api/v1/admin/recording', (req, res, next) => (home.station ? home.station.operatorRouter(req, res, next) : next()))
    .use('/api/v1/recording', (req, res, next) => (home.station ? home.station.controlRouter(req, res, next) : next()))
    .use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  const server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  cleanups.push(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = async (url, body, headers) => {
    const { status, text } = await wire(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status, body: json(text) };
  };
  vi.stubGlobal('fetch', async (url, { method = 'GET', headers, body } = {}) => {
    const { pathname, search, origin: asked } = new URL(url, 'http://page.example');
    if (home.down) throw new TypeError('Failed to fetch');
    const { status, text } = await wire(origin + pathname + search, { method, headers, body });
    if (pathname.includes('/recording/')) traffic.push({ method, path: pathname, url: asked + pathname + search, status, sent: json(body ?? ''), got: json(text) });
    return new Response(text, { status });
  });
  /** Somebody else's request, past this page. */
  home.elsewhere = (action, body) => post(`${origin}/api/v1/admin/recording/${action}`, body);
  home.show = async (method, body) => {
    const display = `http://127.0.0.1:${studio.config.displayPort}`;
    return post(`${display}/display/${method}`, body, { Origin: display });
  };
  return home;
}

/** The filming screen: types the code and keeps reading, as its page does. */
async function filmingScreen(home, code) {
  const { status, body } = await home.show('attach', { token: code });
  if (status !== 200) return { refused: true };
  const { sessionToken, generation, takeId } = body;
  const session = { sessionToken, generation, takeId };
  const shown = { state: null };
  const read = async () => { const next = await home.show('read', session); shown.state = next.status === 200 ? next.body : null; };
  await read();
  const timer = setInterval(() => { void read().catch(() => {}); }, 500);
  cleanups.push(() => clearInterval(timer));
  return { shown, close: async () => { clearInterval(timer); await home.show('detach', session); } };
}

const open = () => render(<MantineProvider><MemoryRouter initialEntries={['/admin/director']}>
  <PublicAuthContext.Provider value={{ data: {}, demo: true }}><Director /></PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
const section = () => within(screen.getByRole('region', { name: 'Recording' }));
const step = name => screen.findByRole('heading', { level: 3, name: new RegExp(`${name}$`) });
const button = name => section().getByRole('button', { name });
/** Presses a button once the page has finished with the one before. */
async function press(name) {
  const found = await waitFor(() => {
    const ready = button(name);
    expect(ready).not.toHaveAttribute('aria-busy');
    expect(ready).not.toBeDisabled();
    return ready;
  });
  found.focus();
  await act(async () => { fireEvent.click(found); });
}
const text = () => screen.getByRole('region', { name: 'Recording' }).textContent;
const posts = () => traffic.filter(({ method }) => method === 'POST').map(({ path }) => path.split('/recording/')[1]);
const startOfMoment = () => screen.getByRole('button', { name: /Popeye is one ride short$/ });
const shownCode = () => document.querySelector('.director-code')?.textContent;

const chosen = async () => { await step('Choose what is filmed'); await press('Continue'); await step('Take the equipment'); };
const taken = async () => { await chosen(); await press('Take the equipment'); await step('Open the filming screen'); };
async function connected(home) {
  await taken();
  await press('Show the access code');
  const code = await waitFor(() => { expect(shownCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/); return shownCode(); });
  const display = await filmingScreen(home, code);
  await step('Film');
  return { code, display };
}
async function filming(home) {
  const set = await connected(home);
  await press('Start the take');
  await waitFor(() => button('Play'));
  return set;
}

it('shows nothing where recording is not set up, and stops asking', async () => {
  await household({ recording: false });
  open();
  await screen.findByRole('list', { name: 'Moments' });
  await waitFor(() => expect(traffic).toHaveLength(1));
  expect(traffic[0]).toMatchObject({ path: '/api/v1/admin/recording/overview', status: 404 });
  expect(screen.queryByRole('region', { name: 'Recording' })).toBeNull();
  expect(screen.queryByText(/recording|filming/i)).toBeNull();
  expect(startOfMoment()).not.toHaveAttribute('aria-disabled');
  await new Promise(resolve => setTimeout(resolve, 5500));
  expect(traffic).toHaveLength(1);
});

it('refuses somebody who is not an administrator', async () => {
  const home = await household();
  home.person.admin = false;
  for (const [action, body] of [['overview'], ['takes', {}], ['display/bind', {}], ['handback', {}]]) {
    expect(await home.elsewhere(action, body)).toEqual({ status: 404, body: { code: 'recording_unavailable' } });
  }
  home.person.admin = true;
  open();
  await step('Choose what is filmed');
  home.person.admin = false;
  await press('Continue');
  expect((await section().findAllByRole('alert')).map(({ textContent }) => textContent).join()).toMatch(/no longer lets this page record/);
  expect(home.studio.ledger().grants).toEqual([]);
});

it('leads through a whole take, one step at a time', async () => {
  const home = await household();
  open();
  await step('Step 1 of 6. Choose what is filmed');
  expect(text()).toMatch(/WhoPopeye.*ProgramSynthetic ride, 20 minutes.*RoomStudio room.*Filming screenStudio screen.*ControllerController 1/);
  expect(screen.getByRole('region', { name: 'Recording' }).querySelector('img').getAttribute('src')).toContain('/static/img/users/popeye');
  expect(section().getAllByRole('checkbox').map(box => box.checked)).toEqual([true, true]);
  await press('Continue');

  await step('Step 2 of 6. Take the equipment');
  expect(document.activeElement.textContent).toContain('Take the equipment');
  expect(text()).toMatch(/Strap \(heart rate\) stops going to Fitness at home\. Receiver 1 sends it to the take only/);
  expect(text()).toMatch(/nothing goes back by itself/);
  // Nothing is reserved until the person agrees.
  expect(home.studio.ledger().grants).toEqual([]);
  await press('Take the equipment');

  await step('Step 3 of 6. Open the filming screen');
  expect(text()).toContain(`http://127.0.0.1:${home.studio.config.displayPort}/`);
  await waitFor(() => expect(startOfMoment()).toHaveAttribute('aria-disabled', 'true'));
  await press('Show the access code');
  const code = await waitFor(() => { expect(shownCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/); return shownCode(); });
  const display = await filmingScreen(home, code);

  await step('Step 4 of 6. Film');
  expect(screen.getByRole('region', { name: 'Recording' }).textContent).not.toContain(code);
  // Blank until the start.
  expect(display.shown.state).not.toHaveProperty('program');
  await press('Start the take');
  await waitFor(() => button('Play'));
  expect(section().getByRole('timer').textContent).toBe('0:00 of 20:00');
  await press('Play');
  await waitFor(() => button('Pause'));
  await waitFor(() => expect(section().getByRole('timer').textContent).toMatch(/^0:0[1-9] of/));
  await waitFor(() => expect(display.shown.state).toMatchObject({ playback: 'playing', program: { title: 'Synthetic ride' } }));
  await press('Pause');
  await waitFor(() => button('Play'));
  await waitFor(() => expect(display.shown.state.playback).toBe('paused'));

  await press('End the take');
  await step('Step 5 of 6. End the take');
  fireEvent.click(section().getByRole('radio', { name: 'It has to be filmed again' }));
  await press('End the take');

  await step('Step 6 of 6. Hand the equipment back');
  expect(home.studio.ledger().grants[0]).toMatchObject({ state: 'ended', end: { reason: 'film-again' } });
  expect(text()).toContain('Reason: It has to be filmed again.');
  expect(text()).not.toContain('on another page');
  await waitFor(() => expect(display.shown.state).toBeNull());
  // Without the operator's word nothing is even asked.
  expect(button('Hand back')).toHaveAttribute('aria-disabled', 'true');
  await press('Hand back');
  expect(posts()).not.toContain('handback');
  fireEvent.click(section().getByRole('checkbox', { name: 'Receiver 1' }));
  await press('Hand back');

  await step('The equipment is back home');
  expect(home.studio.ledger().grants).toEqual([]);
  await waitFor(() => expect(startOfMoment()).not.toHaveAttribute('aria-disabled'));
  await press('Do it again');
  expect(await screen.findByRole('dialog', { name: 'Do “Popeye is one ride short” again?' })).toBeTruthy();
  expect(posts().filter(action => action !== 'renew')).toEqual(['presentation', 'takes', 'acquire', 'display/bind', 'start', 'control', 'control', 'end', 'handback']);
});

it('films a second take without a restart', async () => {
  const home = await household();
  open();
  await taken();
  await press('Stop this take');
  await press('End the take');
  await step('Hand the equipment back');
  fireEvent.click(section().getByRole('checkbox', { name: 'Receiver 1' }));
  await press('Hand back');
  await press('Film another take');
  await taken();
  expect(home.studio.ledger().grants).toHaveLength(1);
});

it.each([
  ['a workout at home', ({ rooms: [room] }) => { room.activeHomeWorkoutIds = ['controller-1']; }, /A workout is running at home with equipment of Studio room/],
  ['an unhealthy room', ({ rooms: [room] }) => { room.healthy = false; }, /Studio room reports a fault/],
  ['an unpaired controller', ({ rooms: [room] }) => { room.controller.paired = false; }, /Controller 1 is not paired/],
  ['a screen nobody confirmed', ({ rooms: [room] }) => { room.screen.confirmed = false; }, /Studio screen is not confirmed for filming/],
  ['a program that is not approved', ({ programs }) => { programs[0].approved = false; }, /“Synthetic ride” is not approved for filming/],
  ['no usable sensor', ({ rooms: [room] }) => { for (const source of room.sources) source.receiverIds = []; }, /Strap \(heart rate\): the equipment list does not say/],
])('goes no further with %s, and says why', async (_name, change, reason) => {
  await household({ change });
  open();
  const next = await screen.findByRole('button', { name: 'Continue' });
  expect(next).toHaveAttribute('aria-disabled', 'true');
  expect(document.getElementById(next.getAttribute('aria-describedby')).textContent).toMatch(reason);
  await press('Continue');
  expect(posts()).toEqual([]);
});

it('leaves out a sensor that is not ready and films with the others', async () => {
  const home = await household({ change: ({ rooms: [room] }) => { room.activeHomeWorkoutIds = ['bike']; } });
  open();
  const bike = await screen.findByRole('checkbox', { name: 'Bike (cadence)' });
  expect(bike).toBeDisabled();
  expect(bike).not.toBeChecked();
  expect(text()).toContain('Not ready: a workout at home is using it. Finish it first.');
  await taken();
  expect(home.studio.ledger().grants[0].sourceIds).toEqual(['strap']);
});

it('names the receiver that went away, before and after the choice', async () => {
  const home = await household();
  open();
  await chosen();
  await home.studio.disconnect();
  await press('Take the equipment');
  await waitFor(() => expect(text()).toMatch(/Receiver 1 does not answer.*Nothing was taken from home/));
  expect(home.studio.ledger().grants).toEqual([]);
  await press('Back');
  await waitFor(() => expect(text()).toMatch(/Not ready to film.*Strap \(heart rate\): Receiver 1 does not answer/));
});

it('shows a take that a restart interrupted, after a reload too, and the way out', async () => {
  const home = await household();
  const { unmount } = open();
  await filming(home);
  await home.station.close();
  await home.start();
  await step('Hand the equipment back');
  expect(text()).toMatch(/The take was interrupted at .*The station restarted during the take.*Hand the equipment back, then begin a new take/);
  unmount();
  open();
  await step('Hand the equipment back');
  expect(text()).toContain('The station restarted during the take.');
  expect(startOfMoment()).toHaveAttribute('aria-disabled', 'true');
  expect(home.studio.ledger().grants).toHaveLength(1);
  fireEvent.click(section().getByRole('checkbox', { name: 'Receiver 1' }));
  await press('Hand back');
  await step('The equipment is back home');
});

it('shows a lost screen', async () => {
  const home = await household();
  open();
  const { display } = await filming(home);
  await display.close();
  await step('Hand the equipment back');
  expect(text()).toContain('The filming screen was closed or stopped answering.');
});

it('shows a take that ran out while no page was open', async () => {
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
  const home = await household();
  const { unmount } = open();
  await taken();
  unmount();
  vi.setSystemTime(Date.now() + 121_000);
  await waitFor(() => expect(home.studio.ledger().grants[0].state).toBe('interrupted'));
  open();
  await step('Hand the equipment back');
  expect(text()).toContain('No Director page was open for two minutes');
});

it('comes back to the same take after a reload, in every state', async () => {
  const home = await household();
  let { unmount } = open();
  const reload = () => { unmount(); ({ unmount } = open()); };
  await connected(home);
  reload();
  await step('Open the filming screen');
  expect(text()).toMatch(/A screen is connected, but not from this page.*kept nowhere/);
  expect(shownCode()).toBeUndefined();
  await press('Show a new access code');
  const code = await waitFor(() => { expect(shownCode()).toBeTruthy(); return shownCode(); });
  await filmingScreen(home, code);
  await press('Start the take');
  await waitFor(() => button('Play'));

  reload();
  await step('Film');
  // The key for play and pause went with the page. The rest of the way is open.
  expect(text()).toMatch(/This page cannot play or pause.*end it, hand the equipment back and begin a new take/);
  expect(section().queryByRole('button', { name: /^(Play|Pause)$/ })).toBeNull();
  await press('End the take');
  await press('End the take');
  await step('Hand the equipment back');
  reload();
  await step('Hand the equipment back');
  expect(text()).toContain('Reason: The take is finished.');
  // Taken but not yet acquired.
  await home.elsewhere('handback', { generation: 'generation-1', grantId: home.studio.ledger().grants[0].id, receivers: ['receiver-1'], operatorConfirmed: true });
  await step('The equipment is back home');
  const { body } = await home.elsewhere('presentation', { ...home.studio.ref, programId: 'bike-ride' });
  await home.elsewhere('takes', home.studio.selection(body.confirmation.reportDigest));
  reload();
  await step('Take the equipment');
  await press('Take the equipment');
  await step('Open the filming screen');
});

it('says that somebody else ended the take, and handed it back', async () => {
  const home = await household();
  open();
  await filming(home);
  const [{ id: grantId, takeId, generation }] = home.studio.ledger().grants;
  await home.elsewhere('end', { generation, takeId, grantId, reason: 'finished' });
  await step('Hand the equipment back');
  expect(text()).toContain('It was ended on another page.');
  await home.elsewhere('handback', { generation, grantId, receivers: ['receiver-1'], operatorConfirmed: true });
  await step('The equipment is back home');
  expect(text()).toContain('It was handed back on another page.');
});

it('leaves play and pause to the page that gave out the last code', async () => {
  const home = await household();
  open();
  await connected(home);
  const [{ takeId, generation }] = home.studio.ledger().grants;
  const other = await home.elsewhere('display/bind', { generation, takeId, screenId: 'studio-screen', controllerId: 'controller-1' });
  await filmingScreen(home, other.body.displayToken);
  await press('Start the take');
  await press('Play');
  await waitFor(() => expect(text()).toMatch(/no longer takes play and pause from this page.*This page cannot play or pause/));
  expect(home.studio.ledger().grants[0].state).toBe('recording');
});

it('hands nothing back without a confirmation, or while a receiver does not answer', async () => {
  const home = await household();
  open();
  await taken();
  const [{ id: grantId, takeId, generation }] = home.studio.ledger().grants;
  await home.elsewhere('end', { generation, takeId, grantId, reason: 'stopped' });
  const unconfirmed = await home.elsewhere('handback', { generation, grantId, receivers: ['receiver-1'], operatorConfirmed: false });
  expect(unconfirmed.body).toMatchObject({ restored: false });
  await step('Hand the equipment back');
  await home.studio.disconnect();
  fireEvent.click(section().getByRole('checkbox', { name: 'Receiver 1' }));
  await press('Hand back');
  await waitFor(() => expect(text()).toMatch(/Nothing went home yet: Receiver 1 did not confirm/));
  expect(home.studio.ledger().grants).toHaveLength(1);
});

it('keeps the last known state while the station is away', async () => {
  const home = await household();
  open();
  await taken();
  home.down = true;
  await waitFor(() => expect(text()).toContain('The station does not answer right now. This is the last known state.'));
  expect(await step('Open the filming screen')).toBeTruthy();
  home.down = false;
  await waitFor(() => expect(text()).not.toContain('does not answer right now'));
});

it('shows the access code once, and keeps the secrets out of logs, addresses and storage', async () => {
  const stored = vi.spyOn(Object.getPrototypeOf(localStorage), 'setItem');
  const home = await household();
  const { unmount } = open();
  const { code } = await filming(home);
  await press('Play');
  await waitFor(() => button('Pause'));
  const { displayToken, controllerToken } = traffic.find(({ path }) => path.endsWith('/display/bind')).got;
  expect(displayToken).toBe(code);
  // The code works once.
  expect(await filmingScreen(home, code)).toEqual({ refused: true });
  await press('End the take');
  await press('End the take');
  await step('Hand the equipment back');

  const { grants: [{ id: grantId, presentationConfirmation, sources }] } = home.studio.ledger();
  const logged = JSON.stringify([output, Object.values(home.logger).map(log => log.mock.calls)], (_key, value) => (value instanceof Error ? { ...value, text: String(value) } : value));
  expect(logged).toContain('director.recording.asked');
  for (const secret of [displayToken, controllerToken, presentationConfirmation.reportDigest, grantId, ...sources.map(({ alias }) => alias)]) {
    expect(logged).not.toContain(secret);
    expect(document.documentElement.outerHTML).not.toContain(secret);
    expect(window.location.href + document.cookie + traffic.map(({ url }) => url).join()).not.toContain(secret);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, stored.mock.calls])).not.toContain(secret);
  }
  // The code goes nowhere from this page, and the key only to the one route that takes it.
  expect(JSON.stringify(traffic.map(({ sent }) => sent ?? null))).not.toMatch(new RegExp(`${displayToken}|${controllerToken}`));
  unmount();
  open();
  await step('Hand the equipment back');
  expect(document.body.textContent).not.toContain(displayToken);
});
