import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { startStation } from '@/modules/Station/stationSession.js';
import { notifySessionChange } from '@/lib/auth.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { wsService } from '@/services/WebSocketService.js';
import { useRewardEventFeed } from './useRewardEvents.js';
import * as economy from '../public.mjs';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('@/services/WebSocketService.js', () => ({ wsService: {
  subscribeTopic: vi.fn(), onStatusChange: vi.fn(),
} }));

let session, auth, requests, wake, connection, stop;
const person = { learnerId: 'a', context: 'fitness' };
const snapshot = (amount, asOf = '2026-12-29T10:00:00Z') => ({
  mode: 'live', week: '2026-12-28', learnerId: 'a', wallet: { available: amount },
  freshness: { asOf, fresh: true },
});
const event = { id: 'paid', subjects: ['a'], week: '2026-12-28', type: 'silver.earned' };
const page = (cursor, ...events) => ({ cursor, events });
function wrapper({ children }) {
  return <PublicAuthContext.Provider value={auth}>
    <AccessSessionContext.Provider value={session}>{children}</AccessSessionContext.Provider>
  </PublicAuthContext.Provider>;
}
const mount = (options = person) => renderHook(opts => ({
  ...economy.useRewards(opts), events: economy.useRewardEvents(opts),
}), { wrapper, initialProps: options });

beforeEach(() => {
  session = { state: 'signed-in', householdId: 'home', accountId: 'user', personId: 'a', sessionId: 's', policyRevision: 7 };
  auth = { data: { sessionMode: 'scoped', householdId: 'home' }, owner: '["home",null,null]' };
  requests = [];
  DaysideAPI.mockImplementation((path, data, method, { signal }) => new Promise((resolve, reject) => {
    requests.push({ path, signal, resolve, reject });
  }));
  stop = vi.fn();
  wsService.subscribeTopic.mockImplementation((topic, callback) => {
    if (topic === 'economy-rewards') wake = () => callback({ type: 'changed' });
    return stop;
  });
  wsService.onStatusChange.mockImplementation(callback => {
    callback({ connected: true });
    connection = connected => callback({ connected });
    return () => {};
  });
});
afterEach(() => {
  cleanup();
  localStorage.removeItem('dayside.station');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const reads = () => requests.filter(r => r.path.includes('earnings/rewards'));
const streams = () => requests.filter(r => r.path.includes('economy/events'));
const answer = (request, value) => act(async () => { request.resolve(value); });

it('Discard late responses on a learner switch', async () => {
  const { result, rerender } = mount();
  const [first] = reads(), [baseline] = streams();
  await answer(baseline, page('one'));
  act(wake);
  const pending = streams().at(-1);
  session = { ...session, accountId: 'second', personId: 'b', sessionId: 'other' };
  rerender({ ...person, learnerId: 'b' });
  expect(result.current.view).toBeNull();
  expect(first.signal.aborted).toBe(true);
  expect(pending.signal.aborted).toBe(true);
  await answer(first, snapshot(10));
  await answer(pending, page('two', event));
  expect(result.current.view).toBeNull();
  expect(result.current.events).toEqual([]);
  expect(streams().at(-1).path).toBe('api/v1/economy/events?context=fitness&learnerId=b');
  await answer(streams().at(-1), page('b'));
  act(wake);
  await answer(streams().at(-1), page('b2', { ...event, subjects: ['b'] }));
  expect(result.current.events).toHaveLength(1);
  session = { state: 'signed-out' };
  rerender();
  expect(result.current.events).toEqual([]);
  expect(result.current.view).toBeNull();
});

it('shares a read and cursor until the last mount leaves, coalesces notifications and deduplicates replay', async () => {
  const a = mount(), b = mount();
  expect(reads()).toHaveLength(1);
  expect(streams()).toHaveLength(1);
  expect(wsService.subscribeTopic).toHaveBeenCalledTimes(1);
  a.unmount();
  expect(reads()[0].signal.aborted).toBe(false);
  await answer(reads()[0], snapshot(0));
  expect(b.result.current.view.wallet.available).toBe(0);
  act(wake);
  await answer(streams()[0], page('first'));
  expect(streams()[1].path).toContain('&after=first');
  await answer(streams()[1], page('next', event));
  act(() => { connection(false); connection(true); });
  expect(streams()[2].path).toContain('&after=next');
  const settled = { ...event, id: 'closed', type: 'week.settled', week: '2026-12-21' };
  await answer(streams()[2], page('end', event, settled));
  expect(b.result.current.events).toEqual([event, settled]);
  b.unmount();
  expect(stop).toHaveBeenCalledOnce();
});

it('marks same-scope failures stale and keeps newer balances over an older snapshot', async () => {
  const { result } = renderHook(() => economy.useRewards(person), { wrapper });
  await answer(reads()[0], snapshot(12));
  act(() => { result.current.refresh(); });
  expect(reads()[1].path).toContain('fresh=1');
  await act(async () => { reads()[1].reject(Object.assign(new Error('offline'), { transient: true })); });
  expect(result.current.error.message).toBe('offline');
  expect(result.current.view).toMatchObject({ wallet: { available: 12 }, freshness: { fresh: false } });
  act(() => { result.current.refresh(); });
  await answer(reads()[2], snapshot(1, '2026-12-29T09:00:00Z'));
  expect(result.current.view.wallet.available).toBe(12);
  act(() => { result.current.refresh(); });
  await answer(reads()[3], snapshot(15, '2026-12-29T10:01:00Z'));
  expect(result.current.view.freshness.fresh).toBe(true);
  expect(result.current.error).toBeNull();
});

it('drops both caches on a new policy revision and on stream refusal', async () => {
  const { result, rerender } = mount();
  await answer(reads()[0], snapshot(12));
  await answer(streams()[0], page('one'));
  act(wake);
  await answer(streams()[1], page('two', event));
  session = { ...session, policyRevision: 8 };
  rerender();
  expect(result.current.view).toBeNull();
  expect(result.current.events).toEqual([]);
  expect(streams()[2].path).not.toContain('after');
  await answer(reads().at(-1), snapshot(5));
  await act(async () => { streams()[2].reject(Object.assign(new Error('denied'), { status: 403 })); });
  expect(result.current.view).toBeNull();
  expect(result.current.error.status).toBe(403);
  expect(stop).toHaveBeenCalledTimes(2);
});

it('fails closed on missing access, even with caller-supplied credentials and subject hints', () => {
  session = null;
  auth = null;
  mount({ ...person, actor: 'user', householdId: 'home', screen: 'display' });
  expect(requests).toEqual([]);
});

it('reads rewards with nobody signed in when scoped sign-in is off', async () => {
  session = null;
  auth = { data: { needsSetup: false }, owner: '["default",null,null]' };
  const { result } = mount();
  expect(reads()[0].path).toBe('api/v1/earnings/rewards?context=fitness&learnerId=a');
  await answer(reads()[0], snapshot(12));
  expect(result.current.view.wallet.available).toBe(12);
});

it('asks the server when the first sign-in check failed, and shows its refusal', async () => {
  session = null;
  auth = { data: null, error: new Error('timed out'), pending: false };
  const { result } = mount();
  await act(async () => { reads()[0].reject(Object.assign(new Error('no'), { status: 401 })); });
  expect(result.current.view).toBeNull();
});

it.each([undefined, 'den'])('keeps the board while a move rechecks the sign-in (screen %s)', async screen => {
  session = null;
  if (screen) window.dayside = { deviceId: screen };
  try {
    auth = { data: { needsSetup: false }, owner: '["default",null,null]' };
    const { result, rerender } = mount();
    await answer(reads()[0], snapshot(12));
    auth = { ...auth, pending: true };
    rerender(person);
    expect(result.current.view.wallet.available).toBe(12);
    // Too slow: SetupCheck gives up and drops its answer.
    auth = { data: null, error: new Error('timed out'), pending: false };
    rerender(person);
    expect(result.current.view.wallet.available).toBe(12);
    auth = { data: { needsSetup: false }, owner: '["default",null,null]' };
    rerender(person);
    expect(reads()).toHaveLength(1);
    auth = { ...auth, data: { sessionMode: 'scoped', householdId: 'home' }, pending: true };
    rerender(person);
    expect(result.current.view).toBeNull();
  } finally { delete window.dayside; }
});

it('uses the paired station lifecycle and clears the snapshot on screen replacement', async () => {
  session = null;
  localStorage.setItem('dayside.station', '1');
  vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'garage');
  const { result, rerender } = mount();
  await answer(reads()[0], snapshot(11));
  expect(result.current.view.wallet.available).toBe(11);
  vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'gym');
  rerender();
  expect(result.current.view).toBeNull();
  expect(streams()[0].signal.aborted).toBe(true);
});

it('uses the server week for previous and filters participant names, standings and joint events', async () => {
  const { result } = mount({ audience: 'participants', participants: ['a', 'b'], period: 'previous' });
  expect(reads()[0].path).toBe('api/v1/earnings/rewards');
  await answer(reads()[0], snapshot(0));
  expect(reads()[1].path).toContain('week=2026-12-21');
  await answer(reads()[1], { ...snapshot(0), week: '2026-12-21', learnerId: null,
    // An earlier server can still include its duplicate roster during rollout.
    rewards: { personal: { c: { silver: 12 } } },
    learners: [{ learnerId: 'a' }, { learnerId: 'c' }],
    contests: [{ status: 'pending', holderIds: [], leaderIds: ['c'], contenderIds: ['c'], standings: [] },
      { status: 'pending', leaderIds: ['c'], holderIds: [], tied: true, contenderIds: ['a', 'c'], standings: [{ learnerId: 'c' }] }],
  });
  expect(result.current.view.learners).toEqual([{ learnerId: 'a' }]);
  expect(result.current.view.contests[0]).toMatchObject({ leaderIds: [], standings: [], status: 'unknown' });
  expect(result.current.view.contests[1]).toMatchObject({ tied: true, contenderIds: ['a'] });
  expect(result.current.view).not.toHaveProperty('rewards');
  await answer(streams()[0], page('base'));
  act(wake);
  const old = { ...event, id: 'prior', week: '2026-12-21' };
  await answer(streams()[1], page('later', event, old, { ...old, id: 'joint', subjects: ['a', 'c'] }));
  expect(result.current.events).toEqual([old]);
});

it('accepts explicit Mondays and never widens an invalid selection to a roster', () => {
  const { rerender } = mount({ ...person, period: '2026-12-21' });
  expect(reads()[0].path).toContain('week=2026-12-21');
  rerender({ ...person, period: '2026-12-22' });
  rerender({ audience: 'personal' });
  rerender({ audience: 'participants', participants: [] });
  rerender({ context: 'invalid' });
  expect(reads()).toHaveLength(1);
});

it('does not request household data while the selected learner is unavailable', () => {
  const { rerender } = mount({ learnerId: null });
  rerender({ learnerId: undefined });
  rerender({ participants: undefined });
  expect(requests).toEqual([]);
});

it('checks the scoped browser session outside an AuthGate before reading rewards', async () => {
  const current = { ...session, apps: ['fitness'] };
  session = null;
  let accept;
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { accept = resolve; })));
  const { result } = renderHook(() => economy.useRewards(person), { wrapper });
  expect(fetch).toHaveBeenCalledWith('/api/v1/auth/me', expect.anything());
  expect(requests).toEqual([]);
  expect(result.current.loading).toBe(true);
  await act(async () => { accept({ ok: true, json: async () => current }); });
  await answer(reads()[0], snapshot(3));
  expect(result.current.view.wallet.available).toBe(3);
});

it('keeps the accepted cursor after a network failure but discards it on a new context', async () => {
  const { result, rerender } = renderHook(opts => economy.useRewardEvents(opts), { wrapper, initialProps: person });
  await answer(streams()[0], page('baseline'));
  act(wake);
  await act(async () => { streams()[1].reject(new Error('offline')); });
  act(wake);
  expect(streams()[2].path).toContain('after=baseline');
  await answer(streams()[2], page('new', event));
  expect(result.current).toEqual([event]);
  rerender({ ...person, context: 'piano' });
  expect(result.current).toEqual([]);
  expect(streams()[3].path).toBe('api/v1/economy/events?context=piano&learnerId=a');
});

it('rereads embedded identity when the cookie signs in a different account in the same household', async () => {
  const first = { ...session, apps: ['fitness'] };
  const second = { ...first, sessionId: 'second', personId: 'b', accountId: 'other' };
  session = null;
  let current = first;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => current })));
  const { result } = renderHook(() => economy.useRewards(person), { wrapper });
  await act(async () => {});
  await answer(reads()[0], snapshot(11));
  expect(result.current.view.wallet.available).toBe(11);
  current = second;
  await act(async () => notifySessionChange());
  expect(result.current.view).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  await answer(reads()[1], snapshot(7));
  expect(result.current.view.wallet.available).toBe(7);
});

it('clears prior display deliveries and stale wallet reads on a server baseline reset', async () => {
  session = null;
  localStorage.setItem('dayside.station', '1');
  vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den');
  const { result } = mount();
  const feed = renderHook(() => useRewardEventFeed(person), { wrapper });
  const previousKey = feed.result.current.resetKey;
  const claims = feed.result.current.surfaceClaims;
  expect(claims).toBeInstanceOf(Map);
  await answer(streams()[0], page('first'));
  act(wake);
  await answer(reads().at(-1), snapshot(11));
  await answer(streams()[1], page('second', event));
  expect(result.current.events).toEqual([event]);
  act(wake);
  const outstanding = reads().at(-1);
  expect(feed.result.current).toEqual({ events: [event], resetKey: previousKey, surfaceClaims: claims });
  expect(feed.result.current.surfaceClaims).toBe(claims);
  await answer(streams()[2], { ...page('third'), reset: true });
  expect(result.current.events).toEqual([]);
  expect(result.current.view).toBeNull();
  expect(feed.result.current.resetKey).not.toBe(previousKey);
  expect(feed.result.current.surfaceClaims).not.toBe(claims);
  expect(feed.result.current.events).toEqual([]);
  expect(outstanding.signal.aborted).toBe(true);
  await answer(outstanding, snapshot(99));
  expect(result.current.view).toBeNull();
  await answer(reads().at(-1), snapshot(2));
  expect(result.current.view.wallet.available).toBe(2);
  act(wake);
  expect(streams()[3].path).toContain('after=third');
});

it('drops stale state as soon as the paired display loses its session', async () => {
  session = null;
  localStorage.setItem('dayside.station', '1');
  vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den');
  const { result } = mount();
  await answer(reads()[0], snapshot(11));
  expect(result.current.view.wallet.available).toBe(11);
  vi.stubGlobal('indexedDB', undefined);
  await act(async () => {
    const stopRenewal = await startStation();
    stopRenewal();
  });
  expect(result.current.view).toBeNull();
  expect(streams()[0].signal.aborted).toBe(true);
});

it('shares one previous-week discovery even if the events host mounts first', async () => {
  const options = { audience: 'household', period: 'previous' };
  renderHook(() => economy.useRewardEvents(options), { wrapper });
  const { result } = renderHook(() => economy.useRewards(options), { wrapper });
  expect(reads()).toHaveLength(1);
  await answer(reads()[0], snapshot(0));
  await answer(reads()[1], { ...snapshot(4), week: '2026-12-21' });
  expect(result.current.view.week).toBe('2026-12-21');
});

it('aborts the view when only an independent current event listener remains', () => {
  renderHook(() => economy.useRewardEvents(person), { wrapper });
  const view = renderHook(() => economy.useRewards(person), { wrapper });
  view.unmount();
  expect(reads()[0].signal.aborted).toBe(true);
  expect(streams()[0].signal.aborted).toBe(false);
});
