import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import RewardsBoardOverlay from './RewardsBoard/RewardsBoard.jsx';
import RewardCollection from './RewardCollection.jsx';
import { personalRewards } from './rewardModel.js';

afterEach(cleanup);
const profile = { silver: 12, gold: 5.6, pearls: 0.5, gems: ['race'], medallions: { bronze: 4, silver: 2, gold: 1 },
  goals: [{ label: 'New words', id: 'words', state: 'earned', amount: 0.5 }], trophies: [{ ruleId: 'race-pb', label: 'First finish', day: '2026-12-28' }] };
const rewards = { legacy: false, personal: { a: profile, b: { ...structuredClone(profile), silver: 21, trophies: [] } },
  gems: [{ id: 'race', label: 'Sprint', state: 'won', holders: ['a', 'b'], standings: [{ learnerId: 'a', value: 93 }], unit: 'seconds' }] };
const board = { mode: 'live', week: '2026-12-28', learners: [{ learnerId: 'a', name: 'Ada' }, { learnerId: 'b', name: 'Ben' }], rewards };

it('shows six reward types and no roster or scores in the personal view', () => {
  const mine = personalRewards(rewards, 'a');
  expect(mine.contests[0]).not.toHaveProperty('holders');
  expect(mine.contests[0]).not.toHaveProperty('standings');
  const { container } = render(<RewardCollection profile={mine} rings={90} />);
  expect(container.querySelectorAll('[data-type]')).toHaveLength(6);
  for (const label of ['5.6', 'Shared win', 'First finish', '90 fitness rings this week']) expect(screen.getByText(label)).toBeTruthy();
  expect(screen.getByText(/0.5 pearl/)).toBeTruthy();
  expect(screen.queryByText('Ben')).toBeNull();
});

it('keeps a single contest card and allows touch and gamepad control', async () => {
  const keyRef = { current: null };
  render(<RewardsBoardOverlay open surface="fitness" onClose={vi.fn()} idleMs={0} load={async () => board} keyRef={keyRef} />);
  const race = await screen.findByRole('button', { name: /Sprint/ });
  expect(race.textContent).toContain('Ada & Ben');
  fireEvent.click(race);
  expect(screen.getByText('1:33')).toBeTruthy();
  act(() => keyRef.current('Escape'));
  expect(screen.queryByText('1:33')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Ben/ , pressed: false }));
  expect(screen.getByText('21')).toBeTruthy();
  expect(screen.queryByText('First finish')).toBeNull();
  act(() => keyRef.current('ArrowLeft'));
  act(() => keyRef.current('Enter'));
  expect(screen.getByText('1:33')).toBeTruthy();
});

it('celebrates a shared gem once and never repeats a milestone after an evidence gap', async () => {
  const { rewardAwards, rewardSnapshot } = await import('./RewardsBoard/rewardCeremonyModel.js');
  const before = structuredClone(board);
  before.rewards.gems[0].state = 'leading';
  before.rewards.personal.a.trophies = [];
  before.rewards.personal.a.goals[0].amount = 0;
  before.rewards.personal.a.medallions.bronze = 2;
  expect(rewardAwards(rewardSnapshot(before), { ...board, mode: 'dry-run' }).awards).toEqual([]);
  const { awards, snapshot } = rewardAwards(rewardSnapshot(before), board);
  expect(awards.map(a => [a.type, a.count])).toEqual([['gems', 1], ['pearls', 0.5], ['medallions', 2], ['trophies', 1]]);
  expect(awards[0].name).toBe('Ada & Ben');
  const gap = structuredClone(board);
  gap.rewards.personal.a.trophyUnavailable = true;
  gap.rewards.personal.a.trophies = [];
  gap.rewards.personal.a.medallions = null;
  expect(rewardAwards(rewardSnapshot(gap, snapshot), board).awards).toEqual([]);
});

it('keeps distinct open prizes even at the same custom Gold price', () => {
  const contests = ['Diamond', 'Ruby'].map(name => ({
    id: name, state: 'open', label: name + ' race', prize: { name, gold: 9, color: 'cyan' },
  }));
  render(<RewardCollection profile={{ ...personalRewards(rewards, 'a'), contests }} />);
  expect(screen.getAllByText(/9 Gold/)).toHaveLength(2);
  expect(screen.getByText('Ruby')).toBeTruthy();
});
