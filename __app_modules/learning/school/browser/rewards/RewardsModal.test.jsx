import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { DaysideAPI } from '@/lib/api.mjs';
import { wsService } from '@/services/WebSocketService.js';
import { playCoinCue } from '@/lib/economy/coinCeremonyAudio.js';
import RewardsModal from './RewardsModal.jsx';
import RewardsChest from './RewardsChest.jsx';
import { SchoolSurfaceProvider } from '../portal/SchoolSurface.jsx';

vi.mock('@/lib/api.mjs', async importOriginal => ({ ...await importOriginal(), DaysideAPI: vi.fn() }));
vi.mock('@/services/WebSocketService.js', () => ({ wsService: { subscribeTopic: vi.fn(), onStatusChange: vi.fn() } }));
vi.mock('@/lib/economy/coinCeremonyAudio.js', () => ({ playCoinCue: vi.fn() }));

const learner = { id: 'one', name: 'Learner One' };
const session = { state: 'signed-in', householdId: 'home', accountId: 'user', personId: 'person-1', sessionId: 's' };
const auth = { data: { householdId: 'home', sessionMode: 'scoped' } };
const view = {
  mode: 'live', learnerId: 'one', learners: [{ learnerId: 'one', name: learner.name }],
  actions: ['earnings.history'], week: '2026-12-28', freshness: { fresh: false, asOf: '2026-12-29T10:00:00Z' },
  wallet: { available: 24 }, period: { earned: 48 }, contests: [],
  goals: [{ ruleId: 'music', label: 'Practice piano', contexts: ['piano'], progress: 2, target: 5, unit: 'days', state: 'pending', value: 1 }],
};
let page, wake;
const bank = vi.fn();
function Host({ kid = learner, account = session, scoped = false, sound }) {
  const [open, setOpen] = useState(false);
  const content = <>
    <RewardsChest coinCeremony={{ sound }} name={kid.name} learnerId={kid.id} onOpen={() => setOpen(true)} />
    {open && <RewardsModal learner={kid} onClose={() => setOpen(false)} onOpenBank={bank} idleMs={1000} />}
  </>;
  return <PublicAuthContext.Provider value={auth}><AccessSessionContext.Provider value={account}>
    {scoped ? <SchoolSurfaceProvider surfaceId="small">{content}</SchoolSurfaceProvider> : content}
  </AccessSessionContext.Provider></PublicAuthContext.Provider>;
}
beforeEach(() => {
  const proto = Object.getPrototypeOf(document.createElement('dialog'));
  vi.spyOn(proto, 'showModal').mockImplementation(function () { this.setAttribute('open', ''); });
  vi.spyOn(proto, 'close').mockImplementation(function () { this.removeAttribute('open'); });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {} }));
  vi.useFakeTimers();
  page = { cursor: 'first', events: [] };
  wsService.subscribeTopic.mockImplementation((topic, callback) => { if (topic === 'economy-rewards') wake = callback; return () => {}; });
  DaysideAPI.mockImplementation(async path => path.includes('events') ? page : path.includes('/reviews?') ? { reviews: [] } : view);
});
afterEach(() => { cleanup(); localStorage.removeItem('dayside.station'); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
async function openChest() {
  const chest = screen.getByRole('button', { name: /Open Learner/ });
  fireEvent.pointerDown(chest, { pointerType: 'touch' });
  await act(async () => fireEvent.click(chest));
  return chest;
}
it.each([true,false])('Restore focus and protect history (scoped %s)', async scoped => {
  render(<Host scoped={scoped} />);
  const chest = await openChest();
  expect(screen.getByText('Practice piano')).toBeVisible();
  // The closed chest is on a shared wall: the balance is only inside it.
  expect(chest.textContent).toBe('');
  expect(chest.getAttribute('aria-label')).not.toMatch(/\d|Silver/);
  expect(screen.getByLabelText('Available balance')).toHaveTextContent('24 Silver');
  expect(screen.queryByText(/last available|out of date/)).toBeNull();
  expect(DaysideAPI.mock.calls.filter(([url]) => !url.includes('events')).map(([url]) => url))
    .toEqual(['api/v1/earnings/rewards?learnerId=one', 'api/v1/economy/reviews?context=earnings']);
  expect(bank).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Practice piano'));
  expect(screen.getByRole('button', { name: /Back/ })).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(chest).toHaveFocus();
});
it('restarts idle dismissal on keyboard and touch activity', async () => {
  render(<Host />);
  const chest = await openChest();
  for (const event of [fireEvent.keyDown, fireEvent.pointerDown]) {
    act(() => vi.advanceTimersByTime(900));
    event(screen.getByRole('dialog'), { key: 'Tab' });
  }
  act(() => vi.advanceTimersByTime(999));
  expect(screen.getByRole('dialog')).toBeVisible();
  act(() => vi.advanceTimersByTime(1));
  expect(chest).toHaveFocus();
});
it('drops the prior goal and bank entry on learner swap even with a roster grant', async () => {
  const root = render(<Host />);
  await openChest();
  fireEvent.click(screen.getByRole('button', { name: /Bank log/ }));
  expect(bank).toHaveBeenCalledWith('one');
  DaysideAPI.mockImplementation(async path => path.includes('events') ? page : {
    ...view, learnerId: 'two', learners: [{ learnerId: 'two', name: 'Learner Two' }], goals: [], actions: ['earnings.roster.rewards.read'],
  });
  await act(async () => root.rerender(<Host kid={{ id: 'two', name: 'Learner Two' }} />));
  expect(screen.queryByText('Practice piano')).toBeNull();
  expect(screen.queryByRole('button', { name: /Bank log/ })).toBeNull();
});
it('offers scoped sign-in without bank access for a face selection', async () => {
  render(<Host account={{ state: 'signed-out' }} />);
  await openChest();
  fireEvent.click(screen.getByRole('button', { name: /Sign in/ }));
  expect(screen.getByLabelText('Sign-in setup')).toBeVisible();
  expect(DaysideAPI).not.toHaveBeenCalled();
  expect(bank).not.toHaveBeenCalled();
});
it.each([[undefined, 1], ['none', 0], ['NoNe', 0], ['', 0]])('shows a repeated payment once and respects sound %j', async (sound, cues) => {
  render(<Host sound={sound} />);
  await act(async () => {});
  const paid = { id: 'paid', type: 'silver.earned', transactionRef: 't', ruleId: 'math', occurredAt: new Date().toISOString(),
    week: view.week, amount: 2, contexts: ['school'], subjects: ['one'] };
  page = { cursor: 'next', events: [paid, paid] };
  await act(async () => wake());
  expect(screen.getByRole('status')).toHaveTextContent('2 Silver');
  act(() => vi.advanceTimersByTime(8000));
  expect(screen.queryByRole('status')).toBeNull();
  expect(playCoinCue).toHaveBeenCalledTimes(cues);
});

it('clears detail on an account change for the same learner', async () => {
  const root = render(<Host />);
  await openChest();
  fireEvent.click(screen.getByText('Practice piano'));
  expect(screen.getByRole('button', { name: /Back/ })).toBeVisible();
  await act(async () => root.rerender(<Host account={{ ...session, sessionId: 'next' }} />));
  expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
});

it('keeps the paired display on approved Silver without asking for credentials or history', async () => {
  localStorage.setItem('dayside.station', '1');
  vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'school');
  DaysideAPI.mockImplementation(async path => path.includes('events') ? page : {
    ...view, actions: ['room.view'], wallet: { available: 7 }, goals: [],
  });
  render(<Host account={null} />);
  const chest = await openChest();
  expect(chest.textContent).toBe('');
  expect(screen.getByLabelText('Available balance')).toHaveTextContent('7 Silver');
  expect(screen.queryByRole('button', { name: /Bank log|Sign in|Coin history/ })).toBeNull();
  expect(screen.getByText(/personal device/)).toBeVisible();
  expect(DaysideAPI.mock.calls.every(([path]) => /earnings\/rewards|economy\/events/.test(path))).toBe(true);
});

it('returns keyboard focus to the selected period after loading another week', async () => {
  render(<Host />);
  await openChest();
  DaysideAPI.mockImplementation(async path => path.includes('events') ? page :
    path.includes('week=') ? { ...view, week: '2026-12-21', goals: [] } : view);
  const previous = screen.getByRole('button', { name: 'Previous' });
  previous.focus();
  await act(async () => fireEvent.click(previous));
  expect(screen.getByRole('button', { name: 'Previous' })).toHaveFocus();
  expect(screen.queryByText('Practice piano')).toBeNull();
});

it('keeps the week buttons, the focus and Escape in place during a slow read', async () => {
  render(<Host scoped />);
  const chest = await openChest();
  DaysideAPI.mockImplementation(async path => path.includes('week=') ? new Promise(() => {}) : view);
  const previous = screen.getByRole('button', { name: 'Previous' });
  previous.focus();
  await act(async () => fireEvent.click(previous));
  expect(screen.getByText('Loading rewards…')).toBeInTheDocument();
  expect(previous).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(chest).toHaveFocus();
});
