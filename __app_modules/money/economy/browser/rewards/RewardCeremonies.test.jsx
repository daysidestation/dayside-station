import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { wsService } from '@/services/WebSocketService.js';
import { playCoinCue } from '@/lib/economy/coinCeremonyAudio.js';
import * as bridge from '@/lib/economy/RewardCollection.jsx';
import * as economy from '../public.mjs';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('@/services/WebSocketService.js', () => ({ wsService: {
  subscribeTopic: vi.fn(), onStatusChange: vi.fn(),
} }));
vi.mock('@/lib/economy/coinCeremonyAudio.js', () => ({ playCoinCue: vi.fn() }));

const now = '2026-12-29T09:00:00Z';
const options = { context: 'fitness', participants: ['a','b'] };
const paid = { id: 'paid-1', type: 'silver.earned', transactionRef: 'paid-1', ruleId: 'rings',
  occurredAt: now, week: '2026-12-28', amount: 2, contexts: ['fitness'], subjects: ['a'] };
function result(type, extra = {}) {
  const { transactionRef, ...common } = paid;
  return { ...common, type, id: type, resultRef: type, amount: 1, ...extra };
}
const shared = result('gem.shared', { id: 'shared-1', subjects: ['a','b'] });
let session, wake, status, page;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  session = { state: 'signed-in', householdId: 'home', accountId: 'user', personId: 'a', sessionId: 's' };
  page = { events: [], cursor: 'first' };
  DaysideAPI.mockImplementation(async () => page);
  wsService.subscribeTopic.mockImplementation((topic, cb) => { wake = cb; return () => {}; });
  wsService.onStatusChange.mockImplementation(cb => { status = cb; return () => {}; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
async function deliver(...events) {
  page = { events, cursor: 'next' };
  await act(async () => wake());
}
const tick = (ms = 6000) => act(() => vi.advanceTimersByTime(ms));
const current = () => screen.queryByRole('status');
async function mount(initial = {}) {
  expect(economy.RewardCeremonies).toBeTypeOf('function');
  expect(bridge.RewardCeremonies).toBe(economy.RewardCeremonies);
  const host = props => <AccessSessionContext.Provider value={session}>
    <bridge.RewardCeremonies surfaceId="tv" options={options} {...initial} {...props} />
  </AccessSessionContext.Provider>;
  const root = render(host({}));
  await act(async () => {});
  return props => root.rerender(host(props));
}

it('Present one confirmed payment per surface', async () => {
  const issuePayment = vi.fn();
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (method !== 'GET') issuePayment();
    return page;
  });
  const update = await mount({ paused: true });
  await deliver(paid, paid, shared, result('gem.won', { contexts: ['piano'] }),
    result('gem.shared', { id: 'outside', subjects: ['a','c'] }));
  expect(current()).toBeNull();
  update({ paused: false });
  const presentedIds = [current().dataset.eventId];
  expect(current().textContent).toContain('2 Silver');
  await act(async () => { status({ connected: false }); status({ connected: true }); });
  tick();
  presentedIds.push(current().dataset.eventId);
  const sharedAvatars = screen.getAllByRole('img');
  expect(presentedIds).toEqual(['paid-1','shared-1']);
  expect(sharedAvatars).toHaveLength(2);
  expect(issuePayment).not.toHaveBeenCalled();
  tick();
  expect(current()).toBeNull();
  update({ paused: false, surfaceId: 'second' });
  expect(current().dataset.eventId).toBe('paid-1');
  update({ paused: false });
  expect(current()).toBeNull();
});

it('expires progress while paused, resumes once and clears on revocation and logout', async () => {
  const update = await mount({ muted: true });
  update({ paused: true });
  await deliver(result('pearl.progressed', { delta: 3 }), paid, shared);
  tick(90000);
  update({});
  expect(current().dataset.eventId).toBe('paid-1');
  update({ paused: true });
  expect(current()).toBeNull();
  tick();
  update({});
  expect(current().dataset.eventId).toBe('paid-1');
  expect(playCoinCue).not.toHaveBeenCalled();
  page = { reset: true, cursor: 'new', events: [] };
  await act(async () => wake());
  expect(current()).toBeNull();
  await deliver(paid, shared);
  expect(current().dataset.eventId).toBe('paid-1');
  session = { state: 'signed-out' };
  update({});
  expect(current()).toBeNull();
  tick();
  expect(current()).toBeNull();
});

it.each([{ mode: 'off' }, { mode: 'dry-run' }, { simulation: true }, { enabled: false }])(
  'does not replay disabled delivery %o', async flags => {
    const update = await mount();
    await deliver(shared);
    update({ options: { ...options, ...flags } });
    expect(current()).toBeNull();
    await deliver(paid);
    update({});
    expect(current()).toBeNull();
  });

it.each(['micro','toast','spotlight','stage'])('renders a reduced motion %s with one cue per group', async presentation => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
  const update = await mount({ presentation });
  await deliver(paid, { ...paid, id: 'paid-2', transactionRef: 'paid-2', amount: 3 });
  expect(current().dataset.presentation).toBe(presentation);
  expect(current().dataset.motion).toBe('reduced');
  expect(current().textContent).toContain('5 Silver');
  update({ paused: true });
  update({});
  tick();
  expect(current()).toBeNull();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it('distinguishes provisional leads and progress from final results and groups one Gold receipt with its settlement', async () => {
  await mount({ options: { audience: 'household' } });
  await deliver(result('gem.leading'), result('pearl.progressed', { delta: 3 }),
    { ...paid, type: 'pearl.earned', amount: 0.2 }, result('gem.won'), result('medallion.earned', { ruleId: 'medallions-bronze' }),
    result('trophy.unlocked'), { ...paid, id: 'gold', type: 'gold.received', transactionRef: 'close' },
    { ...paid, id: 'settled', type: 'week.settled', transactionRef: 'close' });
  for (const label of ['Provisional lead','Pearl progress +3','0.2 Pearl','Gem won','Bronze Medallion','Trophy unlocked','Week settled · 2 Gold']) {
    expect(current().textContent).toContain(label);
    tick();
  }
  expect(current()).toBeNull();
});

it.each([true, false])('deduplicates live workout receipts in either order, paid first %s', async first => {
  const receipt = (txnId, at = now, mode = 'live') => ({ mode, sessionId: 'workout',
    learners: [{ learnerId: 'a', entries: [{ txnId, at, silver: 2 }] }] });
  const show = body => ({ options: { ...options, workoutPaid: body } });
  const update = await mount(show(receipt('baseline')));
  expect(current()).toBeNull();
  tick(1000);
  update(show(receipt('old','2026-12-29T08:59:59Z')));
  update(show(receipt('simulation', now, 'dry-run')));
  expect(current()).toBeNull();
  const confirm = () => update(show(receipt('paid-1', new Date().toISOString())));
  if (first) confirm();
  else await deliver(paid);
  expect(current().dataset.eventId).toBe('paid-1');
  tick();
  if (first) await deliver(paid);
  else confirm();
  expect(current()).toBeNull();
});

it('does not replay a claimed surface when another host keeps its audience feed mounted', async () => {
  const host = visible => <AccessSessionContext.Provider value={session}>
    <bridge.RewardCeremonies surfaceId="other" options={options} />
    {visible && <bridge.RewardCeremonies surfaceId="tv" options={options} />}
  </AccessSessionContext.Provider>;
  const root = render(host(true));
  await act(async () => {});
  await deliver(paid);
  expect(screen.getAllByRole('status')).toHaveLength(2);
  tick();
  root.rerender(host(false));
  await deliver({ ...paid }, shared);
  root.rerender(host(true));
  expect(screen.getAllByRole('status').map(node => node.dataset.eventId)).toEqual(['shared-1','shared-1']);
});

it('rejects simulated, unconfirmed and unrelated personal events and deduplicates an aliased transaction', async () => {
  await mount({ options: { learnerId: 'a', context: 'fitness' } });
  await deliver({ ...paid, id: 'mock', simulation: true }, { ...paid, id: 'pending', transactionRef: undefined },
    { ...paid, id: 'outside', subjects: ['b'] }, paid, { ...paid, id: 'alias' });
  expect(current().textContent).toContain('2 Silver');
  tick();
  expect(current()).toBeNull();
});

it('drops a paused queue on participant change and ignores preexisting workout receipts', async () => {
  const update = await mount({ paused: true });
  await deliver(paid, shared);
  update({ paused: false, options: { ...options, participants: ['b'], workoutPaid: {
    sessionId: 'old', mode: 'live', learners: [{ learnerId: 'b', entries: [{ txnId: 'old', silver: 3, at: now }] }],
  } } });
  expect(current()).toBeNull();
});

it('keeps a payment present at mount silent when the stream later delivers that transaction', async () => {
  await mount({ options: { ...options, workoutPaid: {
    sessionId: 'old', mode: 'live', learners: [{ learnerId: 'a', entries: [
      { txnId: 'paid-1', silver: 2, at: '2026-12-29T08:59:58Z' },
    ] }],
  } } });
  await deliver({ ...paid, id: 'alias', occurredAt: '2026-12-29T08:59:58Z' });
  expect(current()).toBeNull();
});

it('cancels paused and active cards without replay across a disabled interval', async () => {
  const update = await mount();
  await deliver(paid, shared);
  update({ options: { ...options, mode: 'off' } });
  expect(current()).toBeNull();
  update({});
  tick();
  expect(current()).toBeNull();
});

it('treats a provisional lead as silent and never starts another cue for mute changes', async () => {
  const update = await mount();
  await deliver(result('gem.leading'), paid);
  expect(playCoinCue).not.toHaveBeenCalled();
  tick();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
  update({ muted: true });
  update({});
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it('only admits authorized feed events, even if a host spreads its own events into props', async () => {
  await mount({ events: [paid] });
  expect(current()).toBeNull();
});

it('retains a workout claim across a same-surface remount before the first stream event', async () => {
  function Reader() {
    economy.useRewardEvents(options);
    return null;
  }
  const host = (visible, workoutPaid) => <AccessSessionContext.Provider value={session}>
    <Reader />
    {visible && <bridge.RewardCeremonies surfaceId="tv" options={{ ...options, workoutPaid }} />}
  </AccessSessionContext.Provider>;
  const root = render(host(true));
  await act(async () => {});
  root.rerender(host(true, { mode: 'live', sessionId: 'workout',
    learners: [{ learnerId: 'a', entries: [{ txnId: 'paid-1', at: now, silver: 2 }] }] }));
  expect(current().dataset.eventId).toBe('paid-1');
  root.rerender(host(false));
  await deliver({ ...paid, id: 'alias' });
  root.rerender(host(true));
  expect(current()).toBeNull();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it.each([true, false])('aggregates only unexpired members after a pause, oldest first %s', async oldestFirst => {
  const update = await mount({ paused: true });
  const old = { ...paid, occurredAt: '2026-12-29T08:46:00Z' };
  const fresh = { ...paid, id: 'fresh', transactionRef: 'fresh', amount: 3 };
  const newer = { ...paid, id: 'newer', transactionRef: 'newer', amount: 5 };
  await deliver(...(oldestFirst ? [old, fresh, newer] : [fresh, newer, old]));
  tick(61000);
  update({ paused: false });
  expect(current().dataset.eventId).toBe('fresh');
  expect(current().textContent).toContain('8 Silver');
  tick();
  expect(current()).toBeNull();
});

it('recomputes an interrupted group without playing a second cue', async () => {
  const update = await mount();
  await deliver({ ...paid, occurredAt: '2026-12-29T08:46:00Z' },
    { ...paid, id: 'fresh', transactionRef: 'fresh', amount: 3 });
  expect(current().textContent).toContain('5 Silver');
  update({ paused: true });
  tick(61000);
  update({});
  expect(current().textContent).toContain('3 Silver');
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it('removes an expired member of an active group without replaying its cue', async () => {
  await mount();
  await deliver({ ...paid, occurredAt: new Date(Date.parse(now) - 899000).toISOString() },
    { ...paid, id: 'paid-2', transactionRef: 'paid-2' });
  expect(current().textContent).toContain('4 Silver');
  tick(1000);
  expect(current().textContent).toContain('2 Silver');
  expect(playCoinCue).toHaveBeenCalledTimes(1);
  tick();
  expect(current()).toBeNull();
});
