import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RewardCollection, RewardChest, TransactionDetail } from '../public.mjs';

afterEach(cleanup);
const race = { contestId: 'race', label: 'Cycle race', activity: 'race', stone: 'Ruby', color: '#ee183e',
  value: 5, unit: 'seconds', status: 'pending', holderIds: [], contenderIds: ['a','b'], leaderIds: ['a','b'],
  eligibility: { cooldownWeeks: 1, requireTwo: false, maxPerUser: null },
  standings: [{ learnerId: 'a', value: 84, eligible: true }, { learnerId: 'b', value: 84, eligible: false }] };
const goal = { ruleId: 'practice', activity: 'piano-practice', label: 'Piano practice', unit: 'days',
  target: 4, progress: 2, state: 'pending', offeredAmount: 0.5, awardedAmount: 0, value: 1 };
const view = { week: '2026-12-28', learnerId: 'a', learners: [{ learnerId: 'a', name: 'Ada' }, { learnerId: 'b' }],
  wallet: { available: 0, gold: 5.123456 }, period: { earned: 10, pending: 2, spent: 10 },
  settlement: { projected: 1.5, provisional: true, posted: 0 }, goals: [goal], achievements: { trophies: [] },
  contests: [{ ...race, status: 'won', holderIds: ['a','b'] }] };
const ledger = { userId: 'a', history: [{ label: 'Practice bonus', ids: ['first'], at: '2026-12-28T12:00:00Z', detail: 'First song',
  legs: [{ currency: 'silver', delta: 10 }], balanceAfter: { silver: 12 } }] };
const button = name => screen.getByRole('button', { name });

it('Show one badge per contest and emphasize available Silver', () => {
  render(<RewardCollection view={view} />);
  const wallet = screen.getByLabelText('Available balance');
  const weekly = screen.getByLabelText('Weekly earnings');
  expect(wallet.textContent).toContain('0 Silver');
  expect(weekly.textContent).toContain('10 Silver');
  expect(weekly.textContent).toContain('1 Gem');
  const shared = button(/Cycle race.*Shared win/);
  expect(shared.querySelectorAll('img')).toHaveLength(2);
  expect(screen.queryByText('Trophies')).toBeNull();
  expect(screen.queryByText(/5.123456/)).toBeNull();
  fireEvent.click(shared);
  expect(screen.getByText(/split/i)).toBeTruthy();
  expect(screen.getAllByText(/1:24/)).toHaveLength(2);
  expect(screen.getByText(/1 week/)).toBeTruthy();
  fireEvent.keyDown(button(/Back/), { key: 'Escape' });
  expect(document.activeElement).toBe(button(/Cycle race/));
});

it.each([0, 1, 9, 13])('renders %i competitions once with a long label', count => {
  const contests = Array.from({ length: count }, (_, i) => ({ ...race, contestId: String(i), label: 'Long label '.repeat(7) + i }));
  render(<RewardCollection view={{ ...view, contests }} layout="competition" />);
  const grid = screen.getByLabelText('Weekly contests');
  expect(within(grid).queryAllByRole('button')).toHaveLength(count);
  if (count) expect(button(/Long label.* 0 · Tied/)).toBeTruthy();
  else expect(grid.textContent).toContain('No contests');
});

it('uses contenders, keeps wins separate and preserves unavailable results', () => {
  const contests = [race, { ...race, contenderIds: [] }, { ...race, contenderIds: ['a'] },
    { ...race, status: 'unclaimed' }, { ...race, status: 'unknown', value: null },
    { ...race, status: 'won', holderIds: ['b'] }].map((row, i) => ({ ...row, contestId: String(i) }));
  render(<RewardCollection view={{ ...view, contests, wallet: { available: null } }} interaction="display" />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByLabelText('Available balance').textContent).toContain('Unavailable');
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('Unavailable Gems');
  for (const state of ['empty','leading','tied','unclaimed','unavailable','won'])
    expect(document.querySelector('[data-state="' + state + '"]')).toBeTruthy();
});

it('segments progress, counts explicit awards and shows only earned trophies', () => {
  render(<RewardCollection view={{ ...view, goals: [goal, { ...goal, ruleId: 'achieved', state: 'earned',
    label: 'First piece', awardedAmount: 0.5, progress: 4 }], achievements: { trophies: [{ label: 'Encore', day: view.week }] } }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('0.5 Pearls');
  expect(screen.getByText('Encore')).toBeTruthy();
  const progress = within(button(/Piano practice/)).getByRole('progressbar');
  expect(progress.children).toHaveLength(4);
  expect(progress.getAttribute('aria-valuenow')).toBe('2');
  fireEvent.click(button(/Piano practice/));
  expect(screen.getByText(/0.5 Pearls/)).toBeTruthy();
});

it('gates ledger details by identified subject, clearing them on identity loss', () => {
  const onIdentify = vi.fn();
  const props = { view, ledger, onIdentify };
  const { rerender } = render(<RewardCollection {...props} />);
  fireEvent.click(button(/Coin history/));
  expect(onIdentify).toHaveBeenCalledWith('a');
  expect(screen.queryByText('Practice bonus')).toBeNull();
  rerender(<RewardCollection {...props} identifiedLearnerId="a" />);
  fireEvent.click(button(/Coin history/));
  expect(screen.getByText(/5.123456 Gold/)).toBeTruthy();
  expect(screen.getByText(/1.5 Gold/)).toBeTruthy();
  fireEvent.click(button(/Practice bonus/));
  expect(screen.getByText('First song')).toBeTruthy();
  rerender(<RewardCollection {...props} identifiedLearnerId="b" />);
  expect(screen.queryByText('First song')).toBeNull();
  render(<TransactionDetail ledger={ledger} transaction={JSON.stringify([ledger.history[0].at, ledger.history[0].ids])} learnerId="a" />);
  expect(screen.queryByText('First song')).toBeNull();
});

it('honors section and period controls, stale state and host gamepad input', () => {
  const keyRef = { current: null }, onPeriodChange = vi.fn();
  render(<RewardCollection view={{ ...view, freshness: { fresh: false } }} sections={['goals']} period="current"
    interaction="gamepad" keyRef={keyRef} onPeriodChange={onPeriodChange} />);
  expect(screen.queryByLabelText('Weekly contests')).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/out of date/i);
  button(/Previous/).focus();
  fireEvent.keyDown(document.activeElement, { key: 'Enter' });
  expect(onPeriodChange).toHaveBeenCalledWith('previous');
  keyRef.current('ArrowRight');
  expect(document.activeElement).toBe(button(/This week/));
});

it('opens the animated chest only once', () => {
  const onOpen = vi.fn();
  render(<RewardChest name="Ada" available={0} onOpen={onOpen} />);
  const chest = button(/Ada.*0 Silver/);
  expect(chest.querySelectorAll('svg image')).toHaveLength(3);
  fireEvent.click(chest);
  fireEvent.click(chest);
  fireEvent.animationEnd(chest.querySelector('.school-rewards-chest'), { animationName: 'school-chest-bounce' });
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('never opens private details under a display grant, even with a matching prior identification', () => {
  render(<RewardCollection view={{ ...view, actions: ['room.view'] }} ledger={ledger} identifiedLearnerId="a" />);
  expect(screen.queryByText(/history|wallet details|piano practice|5.123456/i)).toBeNull();
  expect(screen.getByLabelText('Weekly earnings').textContent).toBe('10 Silver earned');
});

it('keeps the opened ledger item stable while new transactions arrive', () => {
  const props = { view, identifiedLearnerId: 'a' };
  const { rerender } = render(<RewardCollection {...props} ledger={ledger} />);
  fireEvent.click(button(/Coin history/));
  fireEvent.click(button(/Practice bonus/));
  const newRow = { ...ledger.history[0], ids: ['other'], label: 'More practice', detail: 'Second song' };
  rerender(<RewardCollection {...props} ledger={{ ...ledger, history: [newRow, ...ledger.history] }} />);
  expect(screen.getByText('First song')).toBeTruthy();
});

it('never infers no earnings when work or results are unavailable', () => {
  render(<RewardCollection view={{ ...view, goals: [{ ...goal, state: 'indeterminate' }], contests: [{ ...race, status: 'unknown' }] }} />);
  const weekly = screen.getByLabelText('Weekly earnings');
  expect(weekly.textContent).toContain('Unavailable Pearls');
  expect(weekly.textContent).toContain('Unavailable Gems');
});

it('does not count an eligible tie as a settled Gem', () => {
  render(<RewardCollection view={{ ...view, contests: [race] }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('0 Gems');
  expect(button(/Tied lead/).querySelectorAll('img')).toHaveLength(2);
});

it('leaves input to the host at the screen edge', () => {
  const keyRef = { current: null };
  render(<RewardCollection view={view} layout="competition" interaction="gamepad" keyRef={keyRef} />);
  const badge = button(/Cycle race/);
  badge.focus();
  badge.getBoundingClientRect = () => ({ width: 100, height: 100, left: 0, top: 0 });
  expect(keyRef.current('ArrowRight')).toBe(false);
  expect(document.activeElement).toBe(badge);
});
