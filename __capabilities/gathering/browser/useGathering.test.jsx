import { act, renderHook } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatheringStation } from '../../../tests/_lib/gatheringStation.mjs';
import { ActivityRefusal, gatheringActivity } from '../server/public.mjs';

let station;
vi.mock('#frontend/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, listener) => { useEffect(() => station.onMessage(listener), [listener]); },
}));
const { startGathering, useGathering } = await import('./useGathering.js');

/** A game no app has: whoever plays adds one. */
function counting() {
  let tell, count = 0;
  return gatheringActivity({
    kind: 'counting', parts: [{ id: 'player', capacity: 1, leads: false, watches: false }],
    open: ({ activityId }) => activityId, view: () => ({ count }),
    act({ ref, action }) { if (action.type !== 'add') throw new ActivityRefusal('unknown_action', 'Only adding'); count += 1; tell({ ref, input: true }); },
    assign() {}, pause() {}, resume() {}, close() {}, release() {}, save: () => null, onChange(listener) { tell = listener; },
  });
}

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const alex = { person: 'alex', name: 'Alex' };
const robin = { person: 'robin', name: 'Robin' };
const page = screen => ({ attendee: alex, screen: { id: screen } });
async function follow(options) {
  const view = renderHook(() => useGathering(options), { wrapper: StrictMode });
  await pass(0);
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  station = gatheringStation({ activities: [counting()] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('joins by name, and then follows what the others do', async () => {
  const { visit, gathering: { id } } = await station.service.start(page('tablet'));
  const { result } = await follow({ id });
  expect(result.current).toMatchObject({ status: 'new', gathering: null, view: null, connected: true });
  await act(() => result.current.join(robin));
  expect(result.current.status).toBe('here');
  expect(result.current.gathering.attendees.map(({ name }) => name)).toEqual(['Alex', 'Robin']);
  // A change is announced.
  await act(() => station.service.openActivity(id, { visit, kind: 'counting' }));
  await pass(0);
  expect(result.current.view).toEqual({ count: 0 });
  // One that was announced while nobody listened is found by the read.
  const before = result.current.gathering.number;
  station.deaf = true;
  await act(() => station.service.join(id, { attendee: { name: 'Sam' }, screen: { id: 'other' } }));
  station.deaf = false;
  expect(result.current.gathering.number).toBe(before);
  await pass(5_000);
  expect(result.current.gathering.attendees).toHaveLength(3);
});

it('never lets an older answer take the place of a newer one', async () => {
  const { visit, gathering: { id } } = await station.service.start(page('tablet'));
  const { result } = await follow({ id });
  await act(() => result.current.join(robin));
  let release;
  station.hold = new Promise(resolve => { release = resolve; });
  await pass(5_000);
  await act(() => station.service.openActivity(id, { visit, kind: 'counting' }));
  const { activity } = result.current.gathering;
  expect(activity).toBeNull();
  const activityId = station.service.viewFor(id, visit).activity.id;
  await act(() => result.current.takePart(activityId, 'player'));
  const { number } = result.current.gathering;
  expect(result.current.view).toEqual({ count: 0 });
  release();
  station.hold = null;
  await pass(0);
  expect(result.current.gathering.number).toBe(number);
  expect(result.current.view).toEqual({ count: 0 });
});

it('acts in what is open, and says why something is refused', async () => {
  const { visit, gathering: { id } } = await station.service.start(page('tablet'));
  const { activity } = await station.service.openActivity(id, { visit, kind: 'counting' });
  const { result } = await follow({ id });
  await act(() => result.current.join(robin));
  let answer;
  await act(async () => { answer = await result.current.act({ type: 'add' }); });
  expect(answer).toMatchObject({ error: 'only_watching', message: 'Take a seat first' });
  await act(() => result.current.takePart(activity.id, 'player'));
  await act(async () => { answer = await result.current.act({ type: 'add' }); });
  expect(answer.error).toBeUndefined();
  expect(result.current.view).toEqual({ count: 1 });
});

it('keeps its visit over a reload, and keeps no visit of another gathering', async () => {
  const { gathering: { id } } = await station.service.start(page('tablet'));
  const first = await follow({ id });
  await act(() => first.result.current.join({ name: 'Jo' }));
  const { you } = first.result.current.gathering;
  first.unmount();
  const again = await follow({ id });
  expect(again.result.current.gathering.you).toEqual(you);
  expect(station.writes().filter(({ path }) => path.endsWith('/join'))).toHaveLength(1);
  const { gathering: other } = await station.service.start(page('tablet'));
  expect((await follow({ id: other.id })).result.current.status).toBe('new');
});

it('comes back by itself as the same person when the station does not know its visit any more', async () => {
  const { gathering: { id } } = await station.service.start(page('tablet'));
  const { result } = await follow({ id });
  await act(() => result.current.join({ name: 'Jo' }));
  const { visit, attendeeId } = result.current.gathering.you;
  // The same screen in another window takes the visit over.
  const { screen } = station.writes().find(({ path }) => path.endsWith('/join')).body;
  await station.service.join(id, { attendee: { id: attendeeId }, screen });
  await pass(5_000);
  expect(result.current.gathering.you).toMatchObject({ attendeeId });
  expect(result.current.gathering.you.visit).not.toBe(visit);
  expect(result.current.gathering.attendees).toHaveLength(2);
});

it('comes back with the name when the station does not know the person either', async () => {
  const { gathering: { id } } = await station.service.start(page('tablet'));
  sessionStorage.setItem(`gathering:${id}`, JSON.stringify({ visit: 'gone', attendeeId: 'gone', attendee: { name: 'Jo' } }));
  const { result } = await follow({ id });
  expect(result.current.gathering.attendees.map(({ name }) => name)).toEqual(['Alex', 'Jo']);
});

it('says that the connection is lost, keeps what it has, and goes on when the station is back', async () => {
  const { gathering: { id } } = await station.service.start(page('tablet'));
  const { result } = await follow({ id });
  await act(() => result.current.join(robin));
  station.down = true;
  await pass(5_000);
  expect(result.current).toMatchObject({ connected: false, status: 'here' });
  expect(result.current.gathering.attendees).toHaveLength(2);
  let answer;
  await act(async () => { answer = await result.current.end(); });
  expect(answer.error).toBe('no_connection');
  station.down = false;
  await pass(5_000);
  expect(result.current.connected).toBe(true);
});

it('says that it is over, for who was in it and for who comes too late', async () => {
  const { visit, gathering: { id } } = await station.service.start(page('tablet'));
  const { result } = await follow({ id });
  await act(() => result.current.join(robin));
  await act(() => station.service.end(id, { visit }));
  await pass(0);
  expect(result.current).toMatchObject({ status: 'over', gathering: null });
  expect(sessionStorage.getItem(`gathering:${id}`)).toBeNull();
  expect((await follow({ id })).result.current.status).toBe('over');
  const asked = station.requests.length;
  await pass(20_000);
  expect(station.requests).toHaveLength(asked);
});

it('joins at once as the person it is told, always as the same screen', async () => {
  const { gathering: { id } } = await station.service.start({ attendee: robin, screen: { id: 'page' } });
  const first = await follow({ id, as: alex, screenId: 'tablet' });
  expect(first.result.current.gathering.attendees.map(({ person }) => person)).toEqual(['robin', 'alex']);
  first.unmount();
  const { result } = await follow({ id, as: alex, screenId: 'tablet' });
  expect(result.current.status).toBe('here');
  expect(station.kept.get(id).visits).toHaveLength(2);
});

it('a page that starts one is in it', async () => {
  const started = await startGathering(alex);
  expect(started.gathering.attendees).toMatchObject([{ person: 'alex' }]);
  await started.openActivity('counting');
  const { result } = await follow({ id: started.id });
  expect(result.current.status).toBe('here');
  expect(result.current.view).toEqual({ count: 0 });
  station.down = true;
  expect(await startGathering(alex)).toMatchObject({ error: 'no_connection' });
});
