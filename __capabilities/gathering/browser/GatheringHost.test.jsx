import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatheringStation } from '../../../tests/_lib/gatheringStation.mjs';
import { gatheringActivity } from '../server/public.mjs';

let station;
vi.mock('#frontend/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, listener) => { useEffect(() => station.onMessage(listener), [listener]); },
}));
const { default: GatheringHost } = await import('./GatheringHost.jsx');

const plain = kind => gatheringActivity({ kind, parts: [{ id: 'player', capacity: 1, leads: false, watches: false }],
  open: ({ activityId }) => activityId, view: () => ({ says: kind }), act() {}, assign() {}, pause() {}, resume() {}, close() {}, release() {}, save: () => null, onChange() {} });
const View = ({ view }) => <p>{`This is ${view.says}`}</p>;
const activities = new Map([['tig', { label: 'tig', start: 'Play tig', View }], ['tag', { label: 'tag', start: 'Play tag', View }]]);
const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  station = gatheringStation({ activities: [plain('tig'), plain('tag'), plain('new')] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('stays where it is while one activity takes the place of another', async () => {
  const { visit, gathering: { id } } = await station.service.start({ attendee: { name: 'Jo' }, screen: { id: 'page' } });
  await station.service.openActivity(id, { visit, kind: 'tig' });
  const { container } = render(<GatheringHost id={id} me={{ id: 'alex', name: 'Alex' }} activities={activities} />);
  await pass(0);
  const host = container.firstChild;
  expect(screen.getByText('This is tig')).toBeTruthy();
  await act(() => station.service.openActivity(id, { visit, kind: 'tag' }));
  await pass(0);
  expect(screen.getByText('This is tag')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Go back to tig' })).toBeTruthy();
  expect(container.firstChild).toBe(host);
});

it('says so when this page cannot show what is open', async () => {
  const { visit, gathering: { id } } = await station.service.start({ attendee: { name: 'Jo' }, screen: { id: 'page' } });
  await station.service.openActivity(id, { visit, kind: 'new' });
  render(<GatheringHost id={id} me={{ id: 'alex', name: 'Alex' }} activities={activities} />);
  await pass(0);
  expect(screen.getByText('This page cannot show what the others are doing. Load it again.')).toBeTruthy();
});
