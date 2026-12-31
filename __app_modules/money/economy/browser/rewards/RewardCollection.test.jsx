import { visibleContest } from '../../portable/contestVisibility.mjs';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PearlGoals, RewardCollection, RewardChest, TransactionDetail } from '../public.mjs';

import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { DaysideAPI } from '@/lib/api.mjs';
import { wsService } from '@/services/WebSocketService.js';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('@/services/WebSocketService.js', () => ({ wsService: {
  subscribeTopic: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}),
} }));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

function Host(props) {
  const [detail, setDetail] = React.useState(null);
  return <RewardCollection {...props} detail={detail} onDetailChange={setDetail} onBack={() => setDetail(null)} />;
}

const race = { contestId: 'race', label: 'Cycle race', activity: 'race', stone: 'Ruby', color: '#ee183e',
  value: 5, unit: 'seconds', status: 'pending', holderIds: [], contenderIds: ['a','b'], leaderIds: ['a','b'],
  eligibility: { cooldownWeeks: 1, requireTwo: false, maxPerUser: null },
  standings: [{ learnerId: 'a', value: 84, eligible: true }, { learnerId: 'b', value: 84, eligible: false }] };
const goal = { ruleId: 'practice', activity: 'piano-practice', label: 'Piano practice', unit: 'days',
  target: 4, progress: 2, state: 'pending', offeredAmount: 0.5, awardedAmount: 0, value: 1 };
const view = { week: '2026-12-28', learnerId: 'a', learners: [{ learnerId: 'a', name: 'Ada' }, { learnerId: 'b' }],
  wallet: { available: 12, gold: 5.123456 }, period: { earned: 10, pending: 2, spent: 10 },
  settlement: { projected: 1.5, provisional: true, posted: 0 }, goals: [goal], achievements: { trophies: [] },
  contests: [{ ...race, status: 'won', holderIds: ['a','b'] }] };
const ledger = { userId: 'a', history: [{ label: 'Practice bonus', ids: ['first'], at: '2026-12-28T12:00:00Z', detail: 'First song',
  legs: [{ currency: 'silver', delta: 10 }], balanceAfter: { silver: 12 } }] };
const button = name => screen.getByRole('button', { name });

it('Show one badge per contest and emphasize available Silver', () => {
  render(<Host view={view} />);
  const wallet = screen.getByLabelText('Available balance');
  const weekly = screen.getByLabelText('Weekly earnings');
  expect(wallet.textContent).toContain('12 Silver');
  expect(weekly.textContent).toContain('10 Silver');
  expect(weekly.textContent).toContain('1 Gem');
  const shared = button(/Cycle race.*Shared win/);
  expect(shared.querySelectorAll('img')).toHaveLength(2);
  expect(screen.queryByText('Trophies')).toBeNull();
  expect(screen.queryByText(/5.123456/)).toBeNull();
  fireEvent.click(shared);
  expect(screen.getByText(/split/i)).toBeTruthy();
  expect(screen.getAllByText(/1:24/)).toHaveLength(2);
  expect(screen.getByText('The winner sits out next week')).toBeTruthy();
  fireEvent.click(button(/Back/));
  expect(button(/Cycle race/)).toBeTruthy();
});

it.each([0, 1, 9, 13])('renders %i competitions once with a long label', count => {
  const contests = Array.from({ length: count }, (_, i) => ({ ...race, contestId: String(i), label: 'Long label '.repeat(7) + i }));
  render(<Host view={{ ...view, contests }} layout="competition" />);
  const grid = screen.getByLabelText('Weekly contests');
  expect(within(grid).queryAllByRole('button')).toHaveLength(count);
  if (count) expect(button(/Long label.* 0 · Tied/)).toBeTruthy();
  else expect(grid.textContent).toContain('No contests');
});

it('uses contenders, keeps wins separate and preserves unavailable results', () => {
  const contests = [race, { ...race, status: 'won', holderIds: ['a'], tied: true }, { ...race, contenderIds: [] }, { ...race, contenderIds: ['a'] },
    { ...race, status: 'unclaimed' }, { ...race, status: 'unknown', value: null },
    { ...race, status: 'won', holderIds: ['b'] }].map((row, i) => ({ ...row, contestId: String(i) }));
  render(<Host view={{ ...view, contests, wallet: { available: null } }} interaction="display" />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByLabelText('Available balance').textContent).toContain('Unavailable');
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('Unavailable Gems');
  for (const state of ['empty','leading','tied','unclaimed','unavailable','won','shared'])
    expect(document.querySelector('[data-state="' + state + '"]')).toBeTruthy();
});

it('segments progress, counts explicit awards and shows no trophies', () => {
  render(<Host view={{ ...view, goals: [goal, { ...goal, ruleId: 'achieved', state: 'earned',
    label: 'First piece', awardedAmount: 0.5, progress: 4 }], achievements: { trophies: [{ label: 'Encore', day: view.week }] } }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('0.5 Pearls');
  expect(screen.queryByText('Encore')).toBeNull();
  const progress = within(button(/Piano practice/)).getByRole('progressbar');
  expect(progress.children).toHaveLength(4);
  expect(progress.getAttribute('aria-valuenow')).toBe('2');
  fireEvent.click(button(/Piano practice/));
  expect(screen.getByText(/0.5 Pearls/)).toBeTruthy();
});

it('gates ledger details by identified subject, clearing them on identity loss', () => {
  const onIdentify = vi.fn();
  const props = { view, ledger, onIdentify };
  const { rerender } = render(<Host {...props} />);
  fireEvent.click(button(/Coin history/));
  expect(onIdentify).toHaveBeenCalledWith('a');
  expect(screen.queryByText('Practice bonus')).toBeNull();
  rerender(<Host {...props} identifiedLearnerId="a" />);
  fireEvent.click(button(/Coin history/));
  expect(screen.getByText(/5.123456 Gold/)).toBeTruthy();
  expect(screen.getByText(/1.5 Gold/)).toBeTruthy();
  fireEvent.click(button(/Practice bonus/));
  expect(screen.getByText('First song')).toBeTruthy();
  rerender(<Host {...props} identifiedLearnerId="b" />);
  expect(screen.queryByText('First song')).toBeNull();
  render(<TransactionDetail ledger={ledger} transaction={JSON.stringify([ledger.history[0].at, ledger.history[0].ids])} learnerId="a" />);
  expect(screen.queryByText('First song')).toBeNull();
});

it('leaves input, focus and navigation to the host', () => {
  const onPeriodChange = vi.fn(), onDetailChange = vi.fn(), onBack = vi.fn(), onKeyDown = vi.fn();
  const props = { view, sections: ['goals'], interaction: 'gamepad', onPeriodChange, onDetailChange, onBack };
  const host = detail => <div onKeyDown={onKeyDown}>
    <button>Host focus</button>
    <RewardCollection {...props} detail={detail} />
  </div>;
  const { rerender } = render(host(null));
  expect(screen.queryByLabelText('Weekly contests')).toBeNull();
  button(/Previous/).focus();
  for (const key of ['ArrowRight', 'Enter', 'Escape']) {
    expect(fireEvent.keyDown(document.activeElement, { key })).toBe(true);
  }
  expect(onKeyDown).toHaveBeenCalledTimes(3);
  expect(onPeriodChange).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button(/Previous/));
  fireEvent.click(button(/Previous/));
  expect(onPeriodChange).toHaveBeenCalledWith('previous');
  fireEvent.click(button(/Piano practice/));
  expect(onDetailChange).toHaveBeenCalledWith({ goal: 'practice' });
  expect(screen.queryByText('Back')).toBeNull();
  button(/Host focus/).focus();
  rerender(host({ goal: 'practice' }));
  expect(document.activeElement).toBe(button(/Host focus/));
  fireEvent.click(button(/Back/));
  expect(onBack).toHaveBeenCalledOnce();
  expect(button(/Back/)).toBeTruthy();
});

it('shows stale feedback only if a refresh fails while retaining a successful initial load', async () => {
  DaysideAPI.mockResolvedValueOnce({ ...view, freshness: { fresh: false, asOf: '2026-12-28T10:00:00Z' } })
    .mockRejectedValueOnce(new Error('offline'));
  const session = { state: 'signed-in', householdId: 'home', accountId: 'user', personId: 'a', sessionId: 's', policyRevision: 7 };
  render(<AccessSessionContext.Provider value={session}>
    <RewardCollection options={{ learnerId: 'a' }} />
  </AccessSessionContext.Provider>);
  await screen.findByLabelText('Available balance');
  expect(screen.queryByRole('status')).toBeNull();
  const wake = wsService.subscribeTopic.mock.calls.find(([topic]) => topic === 'economy-rewards')[1];
  await act(async () => wake({ type: 'changed' }));
  expect(screen.getByRole('status').textContent).toMatch(/out of date/i);
  expect(screen.getByLabelText('Available balance').textContent).toContain('12 Silver');
});

it('opens the animated chest only once', () => {
  const onOpen = vi.fn();
  render(<RewardChest name="Ada" onOpen={onOpen} />);
  const chest = button("Open Ada's rewards");
  expect(chest.querySelectorAll('svg image')).toHaveLength(3);
  fireEvent.click(chest);
  fireEvent.click(chest);
  fireEvent.animationEnd(chest.querySelector('.school-rewards-chest'), { animationName: 'school-chest-bounce' });
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('shows area progress and review state without unlocking private details', () => {
  render(<Host view={{ ...view, actions: ['room.view'], areaProgress: true,
    goals: [{ ...goal, review: 'pending' }] }} ledger={ledger} identifiedLearnerId="a" />);
  expect(screen.getByText('Waiting for sign-off')).toBeTruthy();
  expect(screen.queryByText(/history|wallet details|5.123456/i)).toBeNull();
});

it('never opens private details under a display grant, even with a matching prior identification', () => {
  render(<Host view={{ ...view, actions: ['room.view'] }} ledger={ledger} identifiedLearnerId="a" />);
  expect(screen.queryByText(/history|wallet details|piano practice|5.123456/i)).toBeNull();
  expect(screen.getByLabelText('Weekly earnings').textContent).toBe('10 Silver earned');
});

it('keeps the opened ledger item stable while new transactions arrive', () => {
  const props = { view, identifiedLearnerId: 'a' };
  const { rerender } = render(<Host {...props} ledger={ledger} />);
  fireEvent.click(button(/Coin history/));
  fireEvent.click(button(/Practice bonus/));
  const newRow = { ...ledger.history[0], ids: ['other'], label: 'More practice', detail: 'Second song' };
  rerender(<Host {...props} ledger={{ ...ledger, history: [newRow, ...ledger.history] }} />);
  expect(screen.getByText('First song')).toBeTruthy();
});

it('never infers no earnings when work or results are unavailable', () => {
  render(<Host view={{ ...view, goals: [{ ...goal, state: 'indeterminate' }], contests: [{ ...race, status: 'unknown' }] }} />);
  const weekly = screen.getByLabelText('Weekly earnings');
  expect(weekly.textContent).toContain('Unavailable Pearls');
  expect(weekly.textContent).toContain('Unavailable Gems');
});

it('does not count an eligible tie as a settled Gem', () => {
  render(<Host view={{ ...view, contests: [race] }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).not.toContain('Gem');
  expect(button(/Tied lead/).querySelectorAll('img')).toHaveLength(2);
});

it('completes a cancelled chest animation once and drops pending opens on unmount', () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  const { unmount } = render(<RewardChest onOpen={onOpen} />);
  fireEvent.click(button(/Open/));
  act(() => vi.advanceTimersByTime(600));
  expect(onOpen).toHaveBeenCalledTimes(1);
  fireEvent.click(button(/Open/));
  unmount();
  act(() => vi.advanceTimersByTime(600));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('counts personal wins beside redacted results but preserves unavailable evidence', () => {
  const self = id => id === 'a';
  const contests = [
    view.contests[0],
    { ...race, contestId: 'lead', contenderIds: ['b'], leaderIds: ['b'] },
    { ...race, contestId: 'winner', status: 'won', holderIds: ['b'] },
  ].map(row => visibleContest(visibleContest(row, self), self));
  const { rerender } = render(<Host view={{ ...view, contests }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('1 Gem');
  const missing = { ...race, contestId: 'missing', status: 'unknown' };
  rerender(<Host view={{ ...view, contests: [...contests, visibleContest(missing, self)] }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toContain('Unavailable Gems');
});

it('draws the same panels while loading, and lets nobody read them', () => {
  const { container, rerender } = render(<RewardCollection view={null} loading learner={{ id: 'a', name: 'Kid' }} context="fitness" />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading rewards');
  expect(screen.getByRole('heading', { name: 'Kid’s fitness rewards' })).toBeInTheDocument();
  const body = container.querySelector('.ec-body');
  expect(body).toHaveAttribute('aria-hidden', 'true');
  expect(body.querySelector('button')).toBeNull();
  for (const panel of ['.ec-totals', '.ec-goals', '.ec-contests']) expect(body.querySelector(panel)).toBeInTheDocument();
  rerender(<RewardCollection view={null} loading={false} />);
  expect(screen.getByRole('status')).toHaveTextContent('Rewards unavailable');
});

it('shows the rings on each day of a ring goal', () => {
  const goal = { ruleId: 'g', activity: 'rings', label: '100 rings on 5 days', state: 'pending', progress: 1, target: 5, unit: 'days',
    awardedAmount: 0, offeredAmount: 1, value: 1, days: [{ day: '2026-12-28', rings: 549, met: true }, { day: '2026-12-29', rings: 62, met: false }] };
  const { container } = render(<PearlGoals goals={[goal]} week="2026-12-28" />);
  expect([...container.querySelectorAll('.ec-days > span')].map(cell => [cell.textContent, 'met' in cell.dataset]))
    .toEqual([['Mon549', true], ['Tue62', false], ['Wed–', false], ['Thu–', false], ['Fri–', false], ['Sat–', false]]);
});

it('puts Back and Close last on the page, where a child can reach them', () => {
  const onClose = vi.fn(), onBack = vi.fn();
  const { container, rerender } = render(<RewardCollection view={view} onClose={onClose} onBack={onBack} />);
  const exits = () => container.querySelector('.economy-collection > :last-child');
  expect(within(exits()).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent.trim())).toEqual(['Close rewards']);
  rerender(<RewardCollection view={view} onClose={onClose} onBack={onBack} detail={{ contest: 'race' }} />);
  expect(within(exits()).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent.trim())).toEqual(['Back', 'Close rewards']);
  fireEvent.click(button('Close rewards'));
  expect(onClose).toHaveBeenCalledOnce();
  rerender(<RewardCollection view={view} interaction="display" onClose={onClose} />);
  expect(screen.queryByRole('button', { name: 'Close rewards' })).toBeNull();
});

it('reads a gain over last week as a percentage, and says when nobody has one', () => {
  const improved = { ...race, contestId: 'improved', activity: 'ring-improved', label: 'Most improved', unit: 'percent-vs-last-week', leaderIds: [], contenderIds: [],
    standings: [{ learnerId: 'a', value: -34.3 }] };
  const page = contest => <RewardCollection view={{ ...view, contests: [contest] }} detail={{ contest: 'improved' }} />;
  const { rerender } = render(page(improved));
  expect(screen.getByText('34% less than last week')).toBeTruthy();
  expect(screen.getByText('Nobody has beaten last week yet')).toBeTruthy();
  expect(screen.getByText('Ends Saturday at noon')).toBeTruthy();
  rerender(page({ ...improved, contenderIds: ['a'], standings: [{ learnerId: 'a', value: 26.5 }] }));
  expect(screen.getByText('27% more than last week')).toBeTruthy();
  expect(screen.getByText('Ada leads')).toBeTruthy();
});

it('gives one learner an overview and a page each for Pearls and Gems', () => {
  const goals = Array.from({ length: 10 }, (_, i) => ({ ...goal, ruleId: String(i), label: 'Goal ' + i, progress: i === 7 ? 3 : 0 }));
  const contests = Array.from({ length: 13 }, (_, i) => ({ ...race, contestId: String(i), contexts: i < 6 ? ['fitness', 'school'] : ['piano'], label: 'Contest ' + i, contenderIds: i === 9 ? ['a'] : [] }));
  const page = props => <Host view={{ ...view, goals, contests, achievements: { medallions: { bronze: 2, silver: 3, gold: 1 }, trophies: [{ label: 'Encore', day: view.week }] } }} layout="paged" {...props} />;
  const { container, rerender } = render(page());
  const count = kind => container.querySelectorAll(`[data-${kind}]`).length;
  expect([count('goal'), count('contest')]).toEqual([4, 6]);
  expect(container.querySelector('[data-goal]').dataset.goal).toBe('7');
  expect(container.querySelector('[data-contest]').dataset.contest).toBe('9');
  expect(screen.getByText('3 silver')).toBeTruthy();
  expect(screen.queryByText(/Encore|Troph/)).toBeNull();
  fireEvent.click(button('See all 10 goals'));
  expect([count('goal'), count('contest')]).toEqual([10, 0]);
  fireEvent.click(button(/Goal 3/));
  fireEvent.click(button(/Back/));
  expect(button('Pearls').getAttribute('aria-pressed')).toBe('true'); // back to the page it was opened from
  fireEvent.click(button('Gems'));
  expect([count('goal'), count('contest')]).toEqual([0, 13]);
  const bands = screen.getAllByRole('region');
  expect(bands.map(b => [b.getAttribute('aria-label'), within(b).getAllByRole('button').length])).toEqual([['Piano contests', 7], ['Fitness contests', 6]]);
  // A shared room screen may not show one child's goals: Silver and every contest.
  rerender(page({ view: { ...view, actions: ['room.view'], goals: [], contests } }));
  expect(screen.queryByRole('button', { name: 'Pearls' })).toBeNull();
  expect(count('contest')).toBe(13);
});

it('turns pages when a list is longer than the screen', () => {
  const goals = Array.from({ length: 17 }, (_, i) => ({ ...goal, ruleId: String(i), label: 'Goal ' + i }));
  const { container } = render(<Host view={{ ...view, goals }} layout="paged" />);
  fireEvent.click(button('Pearls'));
  expect(container.querySelectorAll('[data-goal]')).toHaveLength(15);
  fireEvent.click(button('More goals'));
  expect(container.querySelectorAll('[data-goal]')).toHaveLength(2);
  expect(button('More goals').disabled).toBe(true);
});

it('shows only what a learner has: no zeros anywhere, while an unknown amount still says so', () => {
  const nothing = { ...view, wallet: { available: 0, gold: 0 }, period: { earned: 0, spent: 0, pending: 0 }, contests: [race],
    settlement: { projected: 0, posted: 0, provisional: true }, goals: [{ ...goal, progress: 0 }],
    achievements: { medallions: { bronze: 0, silver: 0, gold: 0 } } };
  for (const layout of ['overview', 'paged']) {
    const { container, unmount } = render(<Host view={nothing} layout={layout} identifiedLearnerId="a" />);
    for (const label of ['Available balance', 'Weekly earnings']) expect(screen.queryByLabelText(label)).toBeNull();
    expect(container.textContent).not.toMatch(/Sheet music|\b0\b/);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('0/4 days');
    fireEvent.click(button(/Wallet details/));
    expect(container.textContent).not.toMatch(/\b0\b/);
    unmount();
  }
  render(<Host layout="paged" view={{ ...nothing, wallet: { available: null }, achievements: { medallions: { bronze: 0, silver: 2, gold: null } } }} />);
  expect(screen.getByLabelText('Available balance').textContent).toContain('Unavailable');
  expect(screen.getByText('2 silver')).toBeTruthy();
  expect(screen.getByText('Unavailable gold')).toBeTruthy();
  expect(screen.queryByText(/bronze/)).toBeNull();
});

it('says the week’s Silver only when it differs from the balance', () => {
  const { rerender } = render(<Host view={{ ...view, contests: [], wallet: { available: 10 } }} />);
  expect(screen.queryByText(/earned/)).toBeNull();
  rerender(<Host view={{ ...view, contests: [], wallet: { available: 4 } }} />);
  expect(screen.getByLabelText('Weekly earnings').textContent).toBe('10 Silver earned');
});

it('leaves a zero out of the shared Silver list', () => {
  render(<Host view={{ ...view, learnerId: null, goals: [], learners: [{ learnerId: 'a', name: 'Ada', available: 0 }, { learnerId: 'b', name: 'Bo', available: 5 }] }} />);
  expect(screen.queryByLabelText('0 Silver')).toBeNull();
  expect(screen.getByLabelText('5 Silver')).toBeTruthy();
});

const reviewer = { state: 'signed-in', householdId: 'home', accountId: 'account', personId: 'p-a', sessionId: 'session' };
const reviewPage = (session, props) => <AccessSessionContext.Provider value={session}>
  <Host context="fitness" view={{ ...view, actions: ['earnings.history'] }} {...props} />
</AccessSessionContext.Provider>;

it('refreshes a stale Reflex Ball result before allowing a new decision and never offers self-review', async () => {
  const result = { id: 'old', activity: 'reflex-ball', learner: 'b', score: 17, unit: 'hits' };
  DaysideAPI.mockResolvedValueOnce({ reviews: [result, { ...result, learner: 'a', id: 'own', score: 33 }] })
    .mockRejectedValueOnce({ status: 409, body: { code: 'STALE_PREVIEW' } })
    .mockResolvedValueOnce({ reviews: [{ ...result, id: 'new', score: 18 }] })
    .mockResolvedValueOnce({ state: 'disputed' });
  render(reviewPage(reviewer));
  expect(await screen.findByText(/17 hits/)).toBeInTheDocument();
  expect(screen.queryByText(/33 hits/)).toBeNull();
  expect(DaysideAPI.mock.calls[0][0]).toBe('api/v1/economy/reviews?context=fitness');
  fireEvent.click(button('Vouch'));
  expect(await screen.findByText(/18 hits/)).toBeInTheDocument();
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/economy/reviews/old', { action: 'vouch', context: 'fitness' }, 'POST');
  await act(async () => fireEvent.click(button('Ask a parent')));
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/economy/reviews/new', { action: 'challenge', context: 'fitness' }, 'POST');
  expect(screen.queryByText(/18 hits/)).toBeNull();
});

it('keeps reviews off displays and previous weeks and clears them on sign-out', async () => {
  const { rerender } = render(reviewPage(null, { identifiedLearnerId: 'a' }));
  rerender(reviewPage(reviewer, { interaction: 'display' }));
  rerender(reviewPage(reviewer, { period: 'previous' }));
  expect(DaysideAPI).not.toHaveBeenCalled();
  DaysideAPI.mockResolvedValueOnce({ reviews: [{ id: 'rope', activity: 'jump-rope', learner: 'b', score: 62, unit: 'rotations' }] });
  rerender(reviewPage(reviewer));
  expect(await screen.findByText(/62 rotations/)).toBeInTheDocument();
  rerender(reviewPage(null));
  expect(screen.queryByText('Vouch')).toBeNull();
});

it('labels a challenged result as disputed', () => {
  render(<Host view={{ ...view, contests: [{ ...race, review: 'disputed' }] }} />);
  expect(button(/Cycle race.*Disputed/)).toBeInTheDocument();
});

it('shows a disqualification on the contest after a parent confirms deadlock', () => {
  render(<Host view={{ ...view, contests: [{ ...race, review: 'disqualified' }] }} />);
  expect(button(/Cycle race.*Disqualified/)).toBeInTheDocument();
});

it('shows read-only results without decision controls', async () => {
  DaysideAPI.mockResolvedValueOnce({ readOnly: true, reviews: [{ id: 'rope', activity: 'jump-rope', learner: 'b', score: 62, unit: 'rotations' }] });
  render(reviewPage(reviewer));
  expect(await screen.findByText(/62 rotations/)).toBeInTheDocument();
  expect(screen.queryByText('Vouch')).toBeNull();
  expect(screen.queryByText('Ask a parent')).toBeNull();
});
