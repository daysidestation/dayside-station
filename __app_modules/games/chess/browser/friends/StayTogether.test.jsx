import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '../../../../../frontend/src/lib/auth.js';
import { chessGatheringStation } from '../../../../../tests/_lib/chessGatheringStation.mjs';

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

it('takes in a visitor by the name they give', async () => {
  const { id } = await offer();
  await open(`/chess/friends/${id}`);
  fireEvent.change(screen.getByLabelText('What is your name?'), { target: { value: 'Jo' } });
  await press('Stay together');
  expect(address()).toBe(`/gathering/${saved()[0].id}`);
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
  expect(screen.getByRole('alert').textContent).toBe('This player is in another game');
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
