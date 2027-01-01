import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '../../lib/auth.js';
import { chessGatheringStation } from '../../../../tests/_lib/chessGatheringStation.mjs';

let station;
vi.mock('../../hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, listener) => { useEffect(() => station.subscribe(topic, listener), [topic, listener]); },
}));
const { default: GatheringPage } = await import('./GatheringPage.jsx');

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async name => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await pass(0); };
const button = name => screen.queryByRole('button', { name });
const signIn = sub => act(() => setToken(`x.${btoa(JSON.stringify({ sub }))}.x`));
const alex = { person: 'alex', name: 'Alex' };

async function open(id) {
  const view = render(<StrictMode><MemoryRouter initialEntries={[`/gathering/${id}`]}><Routes>
    <Route path="/gathering/:id" element={<GatheringPage />} />
  </Routes></MemoryRouter></StrictMode>);
  await pass(0);
  return view;
}
async function sayName(name) {
  fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: name } });
  await press('Come in');
}
/** Alex at the piano, alone so far. */
async function atThePiano() {
  const { visit, gathering } = await station.service.start({ attendee: alex, screen: { id: 'piano' } });
  return { id: gathering.id, visit, attendeeId: gathering.you.attendeeId };
}
/** A game between Alex at the piano and Robin on this page. */
async function playing() {
  const piano = await atThePiano();
  signIn('robin');
  const view = await open(piano.id);
  await press('Play chess');
  await press('Alex sits at the piano');
  await press('Robin plays');
  return { ...piano, view };
}
const snapshot = ({ id, visit }) => station.service.viewFor(id, visit);

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  station = chessGatheringStation({ people: [{ id: 'alex', name: 'Alex' }, { id: 'robin', name: 'Robin' }] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { act(() => clearToken()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('asks somebody who is not signed in for a name, and never for a sign-in', async () => {
  const piano = await atThePiano();
  const view = await open(piano.id);
  expect(snapshot(piano).attendees).toHaveLength(1);
  await sayName('Jo');
  expect(snapshot(piano).attendees).toMatchObject([{ name: 'Alex' }, { name: 'Jo', visitor: true }]);
  view.unmount();
  await open(piano.id);
  expect(snapshot(piano).attendees).toHaveLength(2);
  expect(button('Play chess')).toBeTruthy();
});

it('lets in whoever is signed in as themselves, without a question', async () => {
  const piano = await atThePiano();
  signIn('robin');
  await open(piano.id);
  expect(snapshot(piano).attendees).toMatchObject([{ person: 'alex' }, { person: 'robin', name: 'Robin' }]);
});

it('says that nobody else is here, and how they come in', async () => {
  signIn('alex');
  const { id } = await atThePiano();
  await open(id);
  expect(screen.getByText('Nobody else is here yet.')).toBeTruthy();
  await station.service.join(id, { attendee: { name: 'Jo' }, screen: { id: 'page' } });
  await pass(5_000);
  expect(screen.queryByText('Nobody else is here yet.')).toBeNull();
});

it('opens chess, gives out the seats, and plays on the board', async () => {
  const piano = await playing();
  const { activity } = snapshot(piano);
  expect(activity).toMatchObject({ kind: 'chess', part: 'host', view: { state: 'playing' } });
  expect(button('Resign')).toBeTruthy();
  const { game } = activity.view;
  const robinIsWhite = game.guest.color === 'w';
  if (!robinIsWhite) {
    await act(() => station.service.act(piano.id, { visit: piano.visit, activityId: activity.id, action: { type: 'move', ply: 0, from: 'e2', to: 'e4' } }));
    await pass(0);
  }
  const [from, to] = robinIsWhite ? ['d2', 'd4'] : ['d7', 'd5'];
  for (const at of [from, to]) {
    await act(async () => { fireEvent.click(document.querySelector(`[data-square="${at}"]`)); });
    await pass(0);
  }
  expect(snapshot(piano).activity.view.game.moves.at(-1)).toMatchObject({ by: 'robin', from, to });
  // Nothing went around the gathering.
  expect(station.live.writes()).toEqual([]);
});

it('does not offer a visitor the seat at the piano', async () => {
  const { id } = await atThePiano();
  await open(id);
  await sayName('Jo');
  await press('Play chess');
  // One seat after the other, so nobody is offered for both.
  expect(button('Jo plays')).toBeNull();
  expect(button('Jo sits at the piano')).toBeNull();
  expect(button('Alex sits at the piano')).toBeTruthy();
  await press('Alex sits at the piano');
  expect(screen.getByText('Alex sits at the piano.')).toBeTruthy();
  expect(button('Alex plays')).toBeNull();
  await press('Jo plays');
  expect(button('Resign')).toBeTruthy();
});

it("the teacher's page says the player is not ready", async () => {
  const piano = await playing();
  expect(screen.queryByText(/not ready/)).toBeNull();
  await act(() => station.service.seen(piano.id, { visit: piano.visit, ready: false }));
  await pass(0);
  expect(screen.getByText('Alex is not ready yet.')).toBeTruthy();
  expect(button('Resign')).toBeTruthy();
  await act(() => station.service.seen(piano.id, { visit: piano.visit, ready: true }));
  await pass(0);
  expect(screen.queryByText(/not ready/)).toBeNull();
});

it('shows the board to whoever is not playing, with nothing to press on it', async () => {
  const piano = await playing();
  piano.view.unmount();
  sessionStorage.clear();
  act(() => clearToken());
  await open(piano.id);
  await sayName('Jo');
  expect(document.querySelector('.watched-chess')).toBeTruthy();
  expect(button('Resign')).toBeNull();
  expect(screen.getByText(/'s turn/)).toBeTruthy();
});

it('keeps the board while the connection is lost, and says so', async () => {
  await playing();
  station.lose(true);
  await pass(5_000);
  expect(screen.getByText('Lost the connection. Trying again.')).toBeTruthy();
  expect(document.querySelector('[data-square="e4"]')).toBeTruthy();
  station.lose(false);
  await pass(5_000);
  expect(screen.queryByText(/Lost the connection/)).toBeNull();
});

it('plays again with the same people in the same seats', async () => {
  const piano = await playing();
  const first = snapshot(piano).activity;
  await press('Resign');
  await press('Yes, resign');
  await press('Play again');
  const second = snapshot(piano).activity;
  expect(second.view.state).toBe('playing');
  expect(second.view.game.id).not.toBe(first.view.game.id);
  expect(snapshot(piano).activities).toMatchObject([{ id: second.id, holders: [{ part: 'host' }, { part: 'guest' }] }]);
  expect(second.part).toBe('host');
});

it('can put the game away and stay, or finish for everybody', async () => {
  const piano = await playing();
  await press('Finish');
  await press('Put chess away');
  expect(snapshot(piano).activity).toBeNull();
  expect(button('Play chess')).toBeTruthy();
  await press('Finish');
  await press('Finish for everybody');
  expect(station.service.listOpen()).toEqual([]);
  expect(screen.getByText('This is over. You can close this page.')).toBeTruthy();
});

it('says what the station answers when something cannot be done', async () => {
  const piano = await atThePiano();
  const other = await station.chess.offer({ host: { id: 'alex', name: 'Alex' } });
  await station.chess.join(other.id, { player: { id: 'kim', name: 'Kim' } });
  signIn('robin');
  await open(piano.id);
  await press('Play chess');
  await press('Alex sits at the piano');
  await press('Robin plays');
  expect(screen.getByRole('alert').textContent).toBe('This player is in another game');
});

it('tells the station that somebody is using the page, now and then', async () => {
  await playing();
  const used = () => station.gatherings.writes().filter(({ path }) => path.endsWith('/seen')).length;
  const before = used();
  await pass(120_000);
  expect(used()).toBe(before);
  fireEvent.pointerDown(document.body);
  fireEvent.pointerDown(document.body);
  await pass(0);
  expect(used()).toBe(before + 1);
});

it('comes in once the connection is back, when the first try was lost', async () => {
  const piano = await atThePiano();
  signIn('robin');
  const { fetch } = station;
  let lost = true;
  vi.stubGlobal('fetch', async (url, init) => { if (lost && String(url).endsWith('/join')) throw new TypeError('Failed to fetch'); return fetch(url, init); });
  await open(piano.id);
  expect(snapshot(piano).attendees).toHaveLength(1);
  lost = false;
  await pass(10_000);
  expect(snapshot(piano).attendees).toMatchObject([{ person: 'alex' }, { person: 'robin' }]);
  expect(button('Play chess')).toBeTruthy();
});

it.each([['signed in', 'robin'], ['with a name', null]])('says why somebody %s cannot come in, and lets them try again', async (_who, me) => {
  const piano = await atThePiano();
  for (let i = 1; i < 20; i += 1) await station.service.join(piano.id, { attendee: { name: `Guest ${i}` }, screen: { id: `s${i}` } });
  if (me) signIn(me);
  await open(piano.id);
  if (!me) await sayName('Jo');
  expect(screen.getByRole('alert').textContent).toBe('There is no room for more people here.');
  // Those who left make room after a while.
  await pass(5 * 60_000);
  await press(me ? 'Try again' : 'Come in');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Play chess')).toBeTruthy();
});

it('says who is away, and offers them no seat', async () => {
  const piano = await atThePiano();
  const { visit } = await station.service.join(piano.id, { attendee: { person: 'kim', name: 'Kim' }, screen: { id: 'page' } });
  signIn('robin');
  await open(piano.id);
  await press('Play chess');
  expect(button('Alex sits at the piano')).toBeTruthy();
  expect(screen.queryByText('away')).toBeNull();
  for (let i = 0; i < 4; i += 1) { await pass(10_000); station.service.viewFor(piano.id, visit); }
  await pass(5_000);
  expect(screen.getAllByText('away')).toHaveLength(1);
  expect(screen.getByText('away').closest('li').textContent).toContain('Alex');
  expect(button('Alex sits at the piano')).toBeNull();
  expect(button('Kim sits at the piano')).toBeTruthy();
});
