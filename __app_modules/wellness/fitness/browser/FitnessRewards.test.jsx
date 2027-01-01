import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import getLogger from '@/lib/logging/Logger.js';
import { wsService } from '@/services/WebSocketService.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { playCoinCue } from '@/lib/economy/coinCeremonyAudio.js';
import WorkoutCoinCeremony, { isRunOnScreen } from './player/overlays/WorkoutCoinCeremony.jsx';
import FitnessMomentum from './widgets/FitnessMomentum/FitnessMomentum.jsx';

vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));
vi.mock('@/lib/economy/coinCeremonyAudio.js', () => ({ playCoinCue: vi.fn() }));
vi.mock('@/services/WebSocketService.js', () => ({ wsService: {
  subscribeTopic: vi.fn(), onStatusChange: vi.fn(),
} }));
vi.mock('../../../../__capabilities/screen-host/browser/data.mjs', () => ({ useScreenDataState: () => ({ data: [] }), useScreenDataRefetch: () => vi.fn() }));
vi.mock('./useFitnessScreen.js', () => ({ useFitnessScreen: () => ({
  roster: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }],
}) }));
vi.mock('./widgets/FitnessMomentum/reward/RewardEpisodeFlow.jsx', () => ({ default: () => null }));
vi.mock('./widgets/FitnessMomentum/reward/useRewardEpisodes.js', () => ({ useRewardEpisodes: () => ({ byChild: {} }) }));

const learners = [{ learnerId: 'one', name: 'One', available: 24 }, { learnerId: 'two', name: 'Two', available: 32 }];
const race = { contestId: 'cycle', label: 'Cycle race', activity: 'race-pb', contexts: ['fitness'],
  stone: 'Ruby', value: 5, unit: 'seconds', eligibility: {}, status: 'pending',
  standings: learners.map(({ learnerId }) => ({ learnerId, eligible: true, value: 17 })),
  holderIds: [], contenderIds: ['one'], leaderIds: ['one'] };
const snapshot = { mode: 'live', week: '2026-12-28', learners, freshness: { asOf: new Date().toISOString() },
  actions: ['room.view'],
  contests: [race, { ...race, contestId: 'rings', activity: 'rings', label: 'Ring count', unit: 'rings' },
    { ...race, contestId: 'piano', contexts: ['piano'], label: 'Piano competition' }],
  goals: [{ ruleId: 'piano', contexts: ['piano'], label: 'Practice piano' },
    { ruleId: 'ring-days', contexts: ['fitness'], label: 'Ride five days', progress: 2, target: 5 }] };
const riders = [{ profileId: 'one' }, { profileId: 'two' }];
const host = (props = {}) => <PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: 'home' }, owner: 'home' }}>
  <AccessSessionContext.Provider value={{ state: 'signed-in', householdId: 'home', accountId: 'user',
    personId: 'p1', sessionId: 'account', policyRevision: 1 }}>
    <WorkoutCoinCeremony sessionId="ride" roster={riders} {...props}><FitnessMomentum /></WorkoutCoinCeremony>
  </AccessSessionContext.Provider>
</PublicAuthContext.Provider>;
const finish = () => act(async () => {
  window.dispatchEvent(new CustomEvent('fitness-workout-finished', { detail: { sessionId: 'ride' } }));
});
beforeEach(() => {
  window.dayside = { deviceId: 'garage' };
  DaysideAPI.mockImplementation(async path => {
    if (path.includes('/events')) return { cursor: 'start', events: [] };
    if (path.endsWith('/ride/paid')) return { sessionId: 'ride', mode: 'live', learners: learners.map(({ learnerId }) =>
      ({ learnerId, entries: [{ txnId: learnerId, silver: learnerId === 'one' ? 4 : 8, at: new Date().toISOString() }] })) };
    if (path.includes('learnerId=one')) return { ...snapshot, learnerId: 'one', actions: ['earnings.history'], wallet: { available: 24 } };
    return snapshot;
  });
});
afterEach(() => { cleanup(); delete window.dayside; localStorage.clear(); vi.clearAllMocks(); vi.useRealTimers(); });

it('Keep the shared display private', async () => {
  const { rerender } = render(host({ paused: true }));
  await act(async () => {});
  await finish();
  const playedDuringWorkout = playCoinCue.mock.calls.length;
  rerender(host());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  const board = within(screen.getByRole('dialog'));
  expect(screen.queryByText('Practice piano')).toBeNull();
  expect(screen.queryByText('Ride five days')).toBeNull();
  expect(screen.queryByText('Piano competition')).toBeNull();
  expect(screen.getByText('Cycle race')).toBeVisible();
  expect(board.getByLabelText('24 Silver')).toBeVisible();
  expect(board.getByRole('heading', { name: /Ring count/ })).toBeVisible();
  expect(playedDuringWorkout).toBe(0);
  expect(screen.queryByText('+4 Silver')).toBeNull();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.getByText('+4 Silver')).toBeVisible();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it('discards removed riders and their queued payments before resuming, then clears on idle', async () => {
  const { rerender } = render(host({ paused: true }));
  await act(async () => {});
  await finish();
  const roster = [riders[0], { ...riders[1], isActive: false }];
  rerender(host({ paused: true, roster }));
  await act(async () => {});
  await finish();
  expect(playCoinCue).not.toHaveBeenCalled();
  rerender(host({ roster }));
  expect(screen.getByText('+4 Silver')).toBeVisible();
  expect(screen.queryByText('+8 Silver')).toBeNull();
  rerender(host({ sessionId: null }));
  expect(screen.queryByText('+4 Silver')).toBeNull();
});

it('supports remote detail, back, restored focus and idle close on a large screen', async () => {
  const { container } = render(host());
  await act(async () => {});
  const button = screen.getByRole('button', { name: 'Open weekly rewards' });
  fireEvent.click(button);
  const dialog = screen.getByRole('dialog');
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.querySelector('[data-layout="competition"][data-interaction="gamepad"]')).toBeTruthy();
  const raceButton = within(dialog).getByRole('button', { name: /Cycle race/ });
  // Place the two badges side by side in a 1920px viewport.
  raceButton.getBoundingClientRect = () => ({ left: 720, top: 200, right: 1040, bottom: 540 });
  dialog.querySelector('[data-contest="rings"]').getBoundingClientRect = () => ({ left: 1080, top: 200, right: 1400, bottom: 540 });
  expect(raceButton).toHaveFocus();
  fireEvent.keyDown(raceButton, { key: 'ArrowRight' });
  expect(document.activeElement.dataset.contest).toBe('rings');
  fireEvent.keyDown(document.activeElement, { key: 'Enter' });
  expect(screen.getByRole('button', { name: /Back/ })).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(document.activeElement.dataset.contest).toBe('rings');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(button).toHaveFocus();
  vi.useFakeTimers();
  fireEvent.click(button);
  act(() => vi.advanceTimersByTime(45000));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button).toHaveFocus();
});

it('shows only approved fitness goals on a personal screen with self access alone', async () => {
  delete window.dayside;
  const api = DaysideAPI.getMockImplementation();
  DaysideAPI.mockImplementation(async path => {
    if (!path.includes('learnerId=')) throw Object.assign(new Error('No roster'), { status: 403 });
    return api(path);
  });
  render(host({ roster: [riders[0]] }));
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  expect(screen.getByText('Ride five days')).toBeVisible();
  expect(screen.queryByText('Practice piano')).toBeNull();
  expect(screen.queryByLabelText('32 Silver')).toBeNull();
  expect(within(screen.getByRole('dialog')).queryByAltText(/two/i)).toBeNull();
});

it('holds ceremonies throughout a module, queued playback or direct game route', () => {
  expect(isRunOnScreen({ moduleLive: true })).toBe(true);
  expect(isRunOnScreen({ queueLength: 1 })).toBe(true);
  expect(isRunOnScreen({ pathname: '/fitness/module/skyline' })).toBe(true);
  expect(isRunOnScreen({ pathname: '/fitness/menu/all' })).toBe(false);
});

it('allows an active rider to request verified self goals after a multi-rider roster refusal', async () => {
  delete window.dayside;
  const api = DaysideAPI.getMockImplementation();
  DaysideAPI.mockImplementation(async path => {
    if (!path.includes('learnerId=one')) throw Object.assign(new Error('No roster'), { status: 403 });
    return api(path);
  });
  render(host());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open rewards for One' }));
  await act(async () => {});
  expect(screen.getByText('Ride five days')).toBeVisible();
  expect(screen.queryByLabelText('32 Silver')).toBeNull();
  expect(screen.queryByText('Practice piano')).toBeNull();
});

it('rejects a late payment when the workout changes, and leaves an open board alone', async () => {
  const api = DaysideAPI.getMockImplementation();
  let respond;
  DaysideAPI.mockImplementation(path => path.includes('/paid') ? new Promise(resolve => { respond = resolve; }) : api(path));
  const { rerender } = render(host());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  await finish();
  rerender(host({ sessionId: 'new' }));
  await act(async () => respond(await api('/ride/paid')));
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(playCoinCue).not.toHaveBeenCalled();
});

it('shows the household board between workouts, and plays no payment there', async () => {
  render(host({ sessionId: null }));
  await act(async () => {});
  await finish();
  expect(playCoinCue).not.toHaveBeenCalled();
  expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual(['api/v1/earnings/rewards?context=fitness']);
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  const board = within(screen.getByRole('dialog'));
  expect(board.getByText('Cycle race')).toBeVisible();
  expect(board.getByLabelText('32 Silver')).toBeVisible();
});

it.each([['garage screen', { deviceId: 'garage' }], ['browser', undefined]])(
  'opens the board and one rider’s goals on a %s without scoped sign-in', async (_name, dayside) => {
    if (dayside) window.dayside = dayside; else delete window.dayside;
    const api = DaysideAPI.getMockImplementation();
    DaysideAPI.mockImplementation(async path => ({ ...await api(path), actions: ['earnings.history'],
      ...(path.includes('learnerId=two') && { learnerId: 'two', wallet: { available: 32 } }) }));
    render(<PublicAuthContext.Provider value={{ data: { needsSetup: false }, owner: '["default",null,null]' }}>
      <WorkoutCoinCeremony sessionId={null} roster={[]}><FitnessMomentum /></WorkoutCoinCeremony>
    </PublicAuthContext.Provider>);
    await act(async () => {});
    // The other rider leads: choosing this one must not make the contest look open.
    fireEvent.click(screen.getByRole('button', { name: /^Two: 32 silver\. Open/ }));
    await act(async () => {});
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Cycle race · Leading · One/ })).toBeVisible();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /^One: 24 silver\. Leading Cycle race/ }));
    await act(async () => {});
    const board = within(screen.getByRole('dialog'));
    expect(board.getByText('Cycle race')).toBeVisible();
    expect(board.getByText('Ride five days')).toBeVisible();
  });

it('reads the family board but no payment for an inactive and guest-only workout', async () => {
  render(host({ roster: [{ id: 'one', isGuest: true }, { id: 'two', isActive: false }] }));
  await act(async () => {});
  await finish();
  expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual(['api/v1/earnings/rewards?context=fitness']);
});

it('keeps every card’s Silver while straps drop out, the workout ends and the board refreshes', async () => {
  const { rerender } = render(host());
  await act(async () => {});
  const foot = () => screen.getAllByRole('button', { name: /silver\. .*Open weekly rewards/i }).map(b => b.textContent);
  expect(foot()).toEqual(['24', '32']);
  for (const props of [{ roster: [riders[0]] }, { roster: [] }, { sessionId: 'next', roster: riders }, { sessionId: null }]) {
    rerender(host(props));
    expect(foot()).toEqual(['24', '32']); // the same frame, before any answer
    await act(async () => {});
    expect(foot()).toEqual(['24', '32']);
  }
  expect(DaysideAPI.mock.calls.filter(([path]) => path.includes('earnings/rewards'))).toHaveLength(1);
});

it('says how much Silver is on the way, on the card and on the board', async () => {
  const api = DaysideAPI.getMockImplementation();
  const onTheWay = { amount: 13, at: '2026-01-05T20:35:00Z' };
  DaysideAPI.mockImplementation(async path => ({ ...await api(path), learners: [{ ...learners[0], onTheWay }, learners[1]] }));
  render(host({ sessionId: null }));
  await act(async () => {});
  expect(screen.getByRole('button', { name: /^One: 24 silver\. 13 more on the way/ })).toHaveTextContent('24+13');
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  expect(within(screen.getByRole('dialog')).getByText(/^\+13 at/)).toBeVisible();
});

it('asks again when the first read fails, and logs what the cards show', async () => {
  vi.useFakeTimers();
  const api = DaysideAPI.getMockImplementation();
  DaysideAPI.mockImplementationOnce(async () => { throw Object.assign(new Error('restarting'), { status: 502 }); });
  render(host({ sessionId: null }));
  await act(async () => {});
  expect(screen.queryByText('24')).toBeNull();
  DaysideAPI.mockImplementation(api);
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.getByText('24')).toBeVisible();
});

it('does not replay a paid receipt and never uses another rider’s Silver', async () => {
  vi.useFakeTimers();
  render(host({ roster: [riders[0]] }));
  await act(async () => {});
  await finish();
  expect(screen.getByText('+4 Silver')).toBeVisible();
  act(() => vi.advanceTimersByTime(3601));
  await finish();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('+8 Silver')).toBeNull();
});

it('keeps a confirmed payment through a sensor refresh for the same active riders', async () => {
  const api = DaysideAPI.getMockImplementation();
  let respond;
  DaysideAPI.mockImplementation(path => path.includes('/paid') ? new Promise(resolve => { respond = resolve; }) : api(path));
  const { rerender } = render(host({ paused: true }));
  await act(async () => {});
  await finish();
  rerender(host({ roster: riders.map(row => ({ ...row, heartRate: 88 })) }));
  await act(async () => respond(await api('/ride/paid')));
  expect(screen.getByText('+4 Silver')).toBeVisible();
});

it('waits for the opaque competition board to close before sounding and showing a receipt', async () => {
  vi.useFakeTimers();
  render(host());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open weekly rewards' }));
  await finish();
  act(() => vi.advanceTimersByTime(8000));
  expect(playCoinCue).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.getByText('+4 Silver')).toBeVisible();
  expect(playCoinCue).toHaveBeenCalledTimes(1);
});

it.each([true, false])('delivers only the verified self feed while its rider remains, removed=%s', async removed => {
  delete window.dayside;
  const api = DaysideAPI.getMockImplementation();
  const callbacks = new Set();
  wsService.subscribeTopic.mockImplementation((topic, wake) => {
    callbacks.add(wake);
    return () => callbacks.delete(wake);
  });
  DaysideAPI.mockImplementation(async path => {
    if (!path.includes('learnerId=one')) throw Object.assign(new Error('No roster'), { status: 403 });
    if (path.includes('/events') && path.includes('after=')) return {
      cursor: 'next', events: ['two', 'one'].map(id => ({ id, transactionRef: id, subjects: [id],
        amount: id === 'one' ? 7 : 9, contexts: ['fitness'], type: 'silver.earned', occurredAt: new Date().toISOString() })),
    };
    return api(path);
  });
  const { rerender } = render(host());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Open rewards for One' }));
  await act(async () => {});
  expect(screen.getByText('Ride five days')).toBeVisible();
  await act(async () => { callbacks.forEach(wake => wake({ type: 'changed' })); });
  expect(playCoinCue).not.toHaveBeenCalled();
  expect(DaysideAPI.mock.calls.some(([path]) => path.includes('/events?context=fitness&learnerId=one&after='))).toBe(true);
  if (removed) {
    rerender(host({ roster: [riders[1]] }));
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(playCoinCue).not.toHaveBeenCalled();
    expect(screen.queryByText('+7 Silver')).toBeNull();
  } else {
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.getByText('+7 Silver')).toBeVisible();
    expect(screen.queryByText('+9 Silver')).toBeNull();
    expect(playCoinCue).toHaveBeenCalledTimes(1);
  }
});

it('logs a failed receipt without sensitive details and ignores a cancelled request', async () => {
  const warn = vi.spyOn(getLogger(), 'warn').mockImplementation(() => {});
  try {
    const api = DaysideAPI.getMockImplementation();
    let reject;
    DaysideAPI.mockImplementation(path => path.endsWith('/paid') ? new Promise((_, fail) => { reject = fail; }) : api(path));
    const { rerender } = render(host());
    await act(async () => {});
    await finish();
    await act(async () => reject(new Error('private details')));
    expect(warn.mock.calls).toEqual([['fitness.workout.receipt-unavailable']]);
    await finish();
    rerender(host({ sessionId: null }));
    await act(async () => reject(new Error('aborted')));
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

it('retains authorized receipt delivery when the sole active rider also has personal goals', async () => {
  delete window.dayside;
  render(host({ roster: [riders[0]] }));
  await act(async () => {});
  await finish();
  expect(screen.getByText('+4 Silver')).toBeVisible();
  expect(screen.queryByText('+8 Silver')).toBeNull();
});

it('keeps the group queue and receipt reads when a rider opens a verified personal board', async () => {
  delete window.dayside;
  vi.useFakeTimers();
  const api = DaysideAPI.getMockImplementation();
  render(host());
  await act(async () => {});
  await finish();
  expect(screen.getByText('+4 Silver')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /One: 24 silver/i }));
  await act(async () => {});
  expect(screen.getByText('Ride five days')).toBeVisible();
  act(() => vi.advanceTimersByTime(8000));
  expect(playCoinCue).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  act(() => vi.advanceTimersByTime(3601));
  expect(screen.getByText('+8 Silver')).toBeVisible();
  expect(within(screen.getByRole('status')).getByAltText('Two')).toBeVisible();
  act(() => vi.advanceTimersByTime(3601));
  DaysideAPI.mockImplementation(async path => path.endsWith('/paid') ? {
    sessionId: 'ride', mode: 'live', learners: [{ learnerId: 'two', entries: [
      { txnId: 'late-two', silver: 12, at: new Date().toISOString() },
    ] }],
  } : api(path));
  await finish();
  expect(screen.getByText('+12 Silver')).toBeVisible();
  expect(playCoinCue).toHaveBeenCalledTimes(3);
});
