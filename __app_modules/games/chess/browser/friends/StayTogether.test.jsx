import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '../../../../../frontend/src/lib/auth.js';
import { chessGatheringStation } from '../../../../../tests/_lib/chessGatheringStation.mjs';
import { PIANO_KEY } from './__fixtures__/chessStation.mjs';

let station;
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, listener) => { useEffect(() => station.subscribe(topic, listener), [topic, listener]); },
}));
const { default: FriendsPage } = await import('./FriendsPage.jsx');

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async name => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await pass(0); };
const signIn = sub => act(() => setToken(`x.${btoa(JSON.stringify({ sub }))}.x`));
const Address = () => <span data-testid="address">{useLocation().pathname}</span>;
const address = () => screen.getByTestId('address').textContent;
async function open(path) {
  const view = render(<StrictMode><MemoryRouter initialEntries={[path]}><Address /><Routes>
    <Route path="/chess/friends" element={<FriendsPage />} />
    <Route path="/chess/friends/:gameId" element={<FriendsPage />} />
    <Route path="/gathering/:id" element={null} />
  </Routes></MemoryRouter></StrictMode>);
  await pass(0);
  return view;
}
const offer = () => station.chess.offer({ host: { id: 'alex', name: 'Alex' }, deviceId: 'piano-1' });
const saved = () => [...station.gatherings.kept.values()];

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  station = chessGatheringStation({ people: [{ id: 'alex', name: 'Alex' }, { id: 'robin', name: 'Robin' }] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { act(() => clearToken()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('takes the two of them and the offered game into a gathering', async () => {
  const { id } = await offer();
  signIn('robin');
  await open('/chess/friends');
  await press('Stay together');
  const [gathering] = saved();
  expect(address()).toBe(`/gathering/${gathering.id}`);
  expect(gathering.attendees).toMatchObject([{ person: 'robin' }, { person: 'alex' }]);
  // The piano is the host's own screen, so it comes in there.
  expect(gathering.visits[1]).toMatchObject({ screenId: 'piano-1' });
  expect(gathering.activities).toMatchObject([{ kind: 'chess', state: 'open', saved: { game: { id } } }]);
  expect(station.chess.get(id)).toMatchObject({ state: 'playing', host: { id: 'alex' }, guest: { id: 'robin', visitor: false } });
  expect(JSON.parse(sessionStorage.getItem(`gathering:${gathering.id}`)).attendee).toEqual({ person: 'robin', name: 'Robin' });
});

it('takes in a visitor by the name they give, who asks at the piano like anybody else', async () => {
  const { id } = await station.chess.offer({ host: { id: 'alex', name: 'Alex' }, deviceId: 'piano-1', key: PIANO_KEY });
  await open(`/chess/friends/${id}`);
  fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: 'Jo' } });
  await press('Stay together');
  expect(address()).toBe(`/gathering/${saved()[0].id}`);
  expect(station.chess.get(id)).toMatchObject({ state: 'open', guest: null, asking: [{ name: 'Jo' }] });
  await station.chess.answer(id, { key: PIANO_KEY, visitor: station.chess.get(id).asking[0].id, yes: true });
  expect(station.chess.get(id).guest).toMatchObject({ name: 'Jo', visitor: true });
});

it('leaves no gathering behind when somebody else was first, and says so', async () => {
  const { id } = await offer();
  signIn('robin');
  await open('/chess/friends');
  station.live.deaf = true;
  await station.chess.join(id, { player: { id: 'kim', name: 'Kim' } });
  await press('Stay together');
  expect(address()).toBe('/chess/friends');
  expect(station.service.listOpen()).toEqual([]);
  expect(screen.getByRole('alert').textContent).toBe('That game has already started.');
});

it('asks once on a double press', async () => {
  await offer();
  signIn('robin');
  await open('/chess/friends');
  await act(async () => {
    const stay = screen.getByRole('button', { name: 'Stay together' });
    fireEvent.click(stay);
    fireEvent.click(stay);
  });
  await pass(0);
  expect(saved()).toHaveLength(1);
});

it('is not offered before school is done, nor for a game that is under way', async () => {
  station.live.people = [{ id: 'alex', name: 'Alex' }, { id: 'robin', name: 'Robin', school: 'left' }];
  const { id } = await offer();
  signIn('robin');
  const view = await open('/chess/friends');
  expect(screen.queryByRole('button', { name: 'Stay together' })).toBeNull();
  view.unmount();
  act(() => clearToken());
  await station.chess.join(id, { player: { id: 'kim', name: 'Kim' } });
  await open('/chess/friends');
  expect(screen.queryByRole('button', { name: 'Stay together' })).toBeNull();
});

const ENDED = 'The game was called off.';
const GONE = 'That game is not there any more.';
it.each([['the list', 'robin'], ["the game's own page", null]])('starts nothing when the offer was withdrawn, and says so on %s', async (_where, me) => {
  const { id } = await offer();
  if (me) signIn(me);
  await open(me ? '/chess/friends' : `/chess/friends/${id}`);
  if (!me) fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: 'Jo' } });
  // The child takes it back at the moment it is taken up.
  station.live.deaf = true;
  await station.chess.leave(id, { by: 'alex' });
  await press('Stay together');
  expect(station.chess.list().filter(({ state }) => state !== 'ended')).toEqual([]);
  expect(station.service.listOpen()).toEqual([]);
  expect(station.gatherings.writes().filter(({ path }) => path.endsWith('/join'))).toEqual([]);
  expect(screen.getByText(GONE)).toBeTruthy();
  await pass(6_000);
  // The game's own page then tells how it ended.
  expect(screen.getByText(me ? GONE : ENDED)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Stay together' })).toBeNull();
});

it('puts the gathering away in the end, also when the connection is lost halfway', async () => {
  await offer();
  signIn('robin');
  await open('/chess/friends');
  const { fetch } = station;
  let lost = false;
  vi.stubGlobal('fetch', async (url, init) => {
    if (String(url).endsWith('/activities')) { lost = true; setTimeout(() => { lost = false; }, 12_000); }
    if (lost) throw new TypeError('Failed to fetch');
    return fetch(url, init);
  });
  await press('Stay together');
  expect(screen.getByRole('alert').textContent).toBe("Couldn't start. Try again.");
  expect(station.service.listOpen()).toHaveLength(1);
  await pass(60_000);
  expect(station.service.listOpen()).toEqual([]);
});
