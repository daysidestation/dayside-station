import { render, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const sessions = [{
  startTime: Date.now() - 3_600_000,
  totalRings: 300,
  participants: {
    user_1: {
      displayName: 'User_1',
      rings: 300,
      zoneMinutes: { active: 20, warm: 10, cool: 5 },
    },
  },
}];
const STANDINGS = { mode: 'live', learners: [{ learnerId: 'user_1', name: 'User_1', available: 27 }], contests: [], goals: [] };
let standings = STANDINGS;
const info = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
let failed = false;
let rosterOverride;
const retry = vi.fn();
let sessionsPayload = { sessions, total: 1 };
vi.mock("../../../../../../__capabilities/screen-host/browser/data/useScreenData.js", () => ({
  useScreenData: () => sessionsPayload,
  useScreenDataState: () => ({ data: sessionsPayload ?? undefined, failed, loading: !failed && !sessionsPayload }),
  useScreenDataRefetch: () => retry,
}));
vi.mock("../../useFitnessScreen.js", () => ({
  useFitnessScreen: () => ({
    roster: rosterOverride ?? [
      { id: 'user_1', name: 'User_1', group_label: 'Dad' },
      { id: 'user_2', name: 'User_2' },
    ],
    householdLabel: 'Kern Family',
    compareWeeks: 4,
    zoneRingRates: { active: 1, warm: 2, hot: 3, fire: 5 },
  }),
}));

let rewardByChild = {};
vi.mock("./reward/useRewardEpisodes.js", () => ({
  useRewardEpisodes: () => ({ byChild: rewardByChild, refresh: () => {} }),
}));
vi.mock("./reward/RewardEpisodeFlow.jsx", () => ({
  default: ({ child, onClose }) => <div role="dialog" aria-label={`Reward for ${child.name}`}><button type="button" onClick={onClose}>Shut</button></div>,
}));

import { FitnessRewardsContext } from '../../player/overlays/WorkoutCoinCeremony.jsx';
function FitnessMomentum() {
  const view = standings?.mode === 'live' ? standings : null;
  return <FitnessRewardsContext.Provider value={{ view, loading: !standings }}><Momentum /></FitnessRewardsContext.Provider>;
}

import Momentum, { dayLabel, weekLabels } from "./FitnessMomentum.jsx";

describe('FitnessMomentum', () => {
  beforeEach(() => { standings = STANDINGS; sessionsPayload = { sessions, total: 1 }; localStorage.clear(); });

  it('shows authorized Silver without a household contest roll-up', () => {
    const { container } = render(<FitnessMomentum />);
    const rail = container.querySelector('button.fitness-momentum__rail');
    expect(rail.querySelector('.fitness-momentum__count').textContent).toBe('27');
    expect(rail.querySelector('.fitness-momentum__chip')).toBeNull();
    expect(rail.getAttribute('aria-label')).toBe('Dad: 27 silver. Open weekly rewards');
  });

  it('a card without a wallet keeps an empty foot, so every card ends level', () => {
    standings = { mode: 'live', learners: [STANDINGS.learners[0]] };
    const [dad, other] = render(<FitnessMomentum />).container.querySelectorAll('.fitness-momentum__card');
    expect(dad.querySelector('button.fitness-momentum__rail')).not.toBeNull();
    const foot = other.querySelector('.fitness-momentum__rail');
    expect(foot.classList.contains('is-empty')).toBe(true);
    expect(foot.tagName).toBe('SPAN');
    expect(foot.textContent).toBe('');
  });

  it('has no feet at all when nobody has a wallet', () => {
    standings = { mode: 'live', learners: [] };
    expect(render(<FitnessMomentum />).container.querySelector('.fitness-momentum__rail')).toBeNull();
  });

  it('opens the Rewards Board from the rail', () => {
    const { container } = render(<FitnessMomentum />);
    expect(document.querySelector('.fitness-competition')).toBeNull();
    fireEvent.click(container.querySelector('button.fitness-momentum__rail'));
    expect(document.querySelector('.fitness-competition')).toBeTruthy();
  });

  it('stacks avatar, this week\'s rings, the bars, then the rail', () => {
    const { container } = render(<FitnessMomentum />);
    const card = container.querySelectorAll('.fitness-momentum__card')[0];
    expect(card.querySelector('.fitness-momentum__who .fitness-momentum__name').textContent).toBe('Dad');
    expect([...card.children].map((el) => el.className.split(' ')[0])).toEqual(['fitness-momentum__who', 'fitness-momentum__hero', 'fitness-momentum__weeks', 'fitness-momentum__rail']);
  });

  it('heads each card with this week\'s rings', () => {
    const { container } = render(<FitnessMomentum />);
    const [dad, other] = container.querySelectorAll('.fitness-momentum__card');
    expect(dad.querySelector('.fitness-momentum__hero .ring-icon')).toBeTruthy();
    expect(dad.querySelector('.fitness-momentum__hero').textContent).toBe('300');
    expect(other.querySelector('.fitness-momentum__hero').textContent).toBe('0');
  });

  it('each bar has its ring count above and its Monday below; the current week is marked', () => {
    const { container } = render(<FitnessMomentum />);
    const dad = container.querySelectorAll('.fitness-momentum__card')[0];
    const tops = [...dad.querySelectorAll('.fitness-momentum__weektop')];
    const labels = [...dad.querySelectorAll('.fitness-momentum__weeklabel')];
    expect(tops).toHaveLength(4);
    expect(labels).toHaveLength(4);
    expect(tops.at(-1).textContent).toBe('300');
    expect(tops.at(-1).classList.contains('is-current')).toBe(true);
    expect(labels.at(-1).classList.contains('is-current')).toBe(true);
    expect(tops.slice(0, -1).some((t) => t.classList.contains('is-current'))).toBe(false);
    expect(labels[0].textContent).toMatch(/^\d{1,2} [A-Z][a-z]{2}$/);
    expect(labels.every((l) => /^\d{1,2}( [A-Z][a-z]{2})?$/.test(l.textContent))).toBe(true);
    // No outlined box: the bar itself carries no current-week mark.
    expect(container.querySelector('.fitness-momentum__weekbar.is-current')).toBeNull();
  });

  it('dayLabel writes day then month, no slash', () => {
    expect(dayLabel(new Date(2026, 9, 19).getTime())).toBe('19 Oct');
    expect(dayLabel(0)).toBe('');
  });

  it('writes the month once, and again only where it changes', () => {
    const weeks = (...days) => days.map(([m, d]) => ({ startMs: new Date(2026, m, d, 4).getTime() }));
    expect(weekLabels(weeks([11, 7], [11, 14], [11, 21], [11, 28]))).toEqual(['7 Dec', '14', '21', '28']);
    expect(weekLabels(weeks([10, 23], [10, 30], [11, 7], [11, 14]))).toEqual(['23 Nov', '30', '7 Dec', '14']);
    expect(weekLabels([{}, {}])).toEqual(['', '']);
  });

  it('has no rail buttons when standings are missing or the economy is off', () => {
    standings = null;
    expect(render(<FitnessMomentum />).container.querySelector('button.fitness-momentum__rail')).toBeNull();
    localStorage.clear();
    standings = { mode: 'off', contestClosed: false, learners: [] };
    expect(render(<FitnessMomentum />).container.querySelector('button.fitness-momentum__rail')).toBeNull();
  });

  it('labels the week and renders one card per member', () => {
    const { container, getByText } = render(<FitnessMomentum />);
    expect(getByText(/Kern Family/)).toBeTruthy();
    expect(container.querySelector('.fitness-momentum__window').textContent).toBe('· this week');
    expect(container.querySelectorAll('.fitness-momentum__card')).toHaveLength(2);
  });

  it('resolves names through DisplayNameResolver (group label → Dad)', () => {
    const { getByText, queryByText } = render(<FitnessMomentum />);
    expect(getByText('Dad')).toBeTruthy();
    expect(queryByText('User_1')).toBeNull();
    expect(getByText('User_2')).toBeTruthy();
  });

  it('draws four weekly bars per person with the current week highlighted', () => {
    const { container } = render(<FitnessMomentum />);
    expect(container.querySelectorAll('.fitness-momentum__weekbar')).toHaveLength(8);
    expect(container.querySelectorAll('.fitness-momentum__weekcol.is-current')).toHaveLength(2);
  });

  it('shows rings as the primary metric with the canonical icon', () => {
    const { container } = render(<FitnessMomentum />);
    expect(container.querySelector('.fitness-momentum__house-rings').textContent).toContain('300');
    expect(container.querySelector('.fitness-momentum__house-rings .ring-icon')).toBeTruthy();
    expect(container.querySelector('.fitness-momentum__weekbar[title="300 rings"]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/min this week|last 7 days/);
  });
});

describe('FitnessMomentum — reward episode badge', () => {
  beforeEach(() => { standings = STANDINGS; sessionsPayload = { sessions, total: 1 }; localStorage.clear(); rewardByChild = {}; });

  const badges = (container) => [...container.querySelectorAll('.fitness-momentum__card')]
    .map((card) => card.querySelector('.fitness-momentum__who button.reward-badge'));

  it('shows the TV badge only for an available or claimed reward', () => {
    for (const [state, shown] of [['available', true], ['claimed', true], ['completed', false], ['locked', false], ['unavailable', false]]) {
      rewardByChild = { user_2: { childId: 'user_2', state } };
      const { container, unmount } = render(<FitnessMomentum />);
      const [first, second] = badges(container);
      expect(first).toBeNull();
      expect(Boolean(second)).toBe(shown);
      if (shown) expect(second.querySelector('svg')).toBeTruthy();
      unmount();
    }
  });

  it('the badge sits on the avatar and leaves the card\'s rows alone', () => {
    rewardByChild = { user_1: { childId: 'user_1', state: 'available' } };
    const card = render(<FitnessMomentum />).container.querySelector('.fitness-momentum__card');
    expect([...card.children].map((el) => el.className.split(' ')[0])).toEqual(['fitness-momentum__who', 'fitness-momentum__hero', 'fitness-momentum__weeks', 'fitness-momentum__rail']);
    expect(card.querySelector('.fitness-momentum__face .reward-badge')).toBeTruthy();
    expect(card.querySelector('.fitness-momentum__name').textContent).toBe('Dad');
  });

  it('tapping the badge opens the flow for that child, once at the widget root', () => {
    rewardByChild = { user_1: { childId: 'user_1', state: 'claimed' }, user_2: { childId: 'user_2', state: 'available' } };
    const { container } = render(<FitnessMomentum />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    fireEvent.click(badges(container)[1]);
    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].getAttribute('aria-label')).toBe('Reward for User_2');
    fireEvent.click(document.querySelector('[role="dialog"] button'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('FitnessMomentum stylesheet', () => {
  const css = () => readFileSync(new URL('./FitnessMomentum.scss', import.meta.url), 'utf8');
  const clampOf = (sel) => css().match(new RegExp(`&__${sel} \\{[^}]*font-size: clamp\\((\\d+)px,[^,]+, (\\d+)px\\)`));

  it('the hero is no bigger than the name', () => {
    expect(Number(clampOf('hero')[2])).toBeLessThanOrEqual(Number(clampOf('name')[2]));
  });

  it('week counts and dates stay readable from across the garage (13px floor)', () => {
    const m = css().match(/&__weektop, &__weeklabel \{[^}]*font-size: clamp\((\d+)px,/);
    expect(Number(m[1])).toBeGreaterThanOrEqual(13);
  });

  it('the current week has no outlined box', () => {
    expect(css()).not.toMatch(/inset 0 0 0 2px/);
  });

  it('the week bars and chips are never partly transparent', () => {
    const css = readFileSync(new URL('./FitnessMomentum.scss', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    expect(css).toMatch(/&__weekbar/);
    for (const m of css.matchAll(/opacity\s*:\s*([^;}]+)/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(1);
  });
});

// The slots of every card, in order, with what fills them stripped away: what decides the layout.
const slots = (container) => [...container.querySelectorAll('.fitness-momentum__card')].map((card) => ({
  rows: [...card.children].map((el) => el.className.split(' ')[0]),
  weeks: card.querySelectorAll('.fitness-momentum__weekcol').length,
  foot: card.querySelector('.fitness-momentum__rail .fitness-momentum__silver') ? 'coin' : null,
}));

describe('FitnessMomentum — nothing moves when the reads land', () => {
  beforeEach(() => { standings = STANDINGS; sessionsPayload = { sessions, total: 1 }; localStorage.clear(); });

  it('before any read, the placeholder has the loaded layout: a card per member, hero, four bars and a foot each', () => {
    sessionsPayload = null;
    standings = null;
    const loading = render(<FitnessMomentum />);
    const before = slots(loading.container);
    expect(before).toEqual([
      { rows: ['fitness-momentum__who', 'fitness-momentum__hero', 'fitness-momentum__weeks', 'fitness-momentum__rail'], weeks: 4, foot: 'coin' },
      { rows: ['fitness-momentum__who', 'fitness-momentum__hero', 'fitness-momentum__weeks', 'fitness-momentum__rail'], weeks: 4, foot: 'coin' },
    ]);
    // Solid placeholders: no shimmer, no skeleton pulse, no live button yet.
    expect(loading.container.querySelector('.skeleton, .shimmer')).toBeNull();
    expect(loading.container.querySelector('button.fitness-momentum__rail')).toBeNull();
    expect(loading.container.querySelectorAll('.fitness-momentum__weekfill.is-placeholder')).toHaveLength(8);
    loading.unmount();
    localStorage.clear();
    // Loaded, both members holding a wallet: the same slots.
    sessionsPayload = { sessions, total: 1 };
    standings = { ...STANDINGS, learners: [...STANDINGS.learners, { ...STANDINGS.learners[0], learnerId: 'user_2', learnerName: 'User_2' }] };
    expect(slots(render(<FitnessMomentum />).container)).toEqual(before);
  });

  it('paints the last good card for this week from the cache, then the fresh reads replace it in place', () => {
    // A first mount with fresh reads keeps them.
    const first = render(<FitnessMomentum />);

    expect(first.container.querySelector('.fitness-momentum__count').textContent).toBe('27');
    first.unmount();
    // The next mount, before any read: the kept content, not a skeleton, in the same layout.
    sessionsPayload = null;
    standings = null;
    const cachedRender = render(<FitnessMomentum />);
    expect(cachedRender.container.querySelector('button.fitness-momentum__rail')).toBeNull();
    expect(cachedRender.container.querySelector('.fitness-momentum__hero--skel')).toBeNull();
    expect(cachedRender.container.querySelector('.fitness-momentum__card .fitness-momentum__silver .fitness-momentum__count').textContent.trim()).toBe('');
    expect(cachedRender.container.querySelector('.fitness-momentum__hero').textContent).toBe('300');
  });

  it('never paints a card kept from another week: the placeholder instead', () => {
    localStorage.setItem('dayside.cache.fitnessMomentum.card:fitness', JSON.stringify({ v: 1, week: 1, at: 0, data: { data: null, standings: STANDINGS } }));
    sessionsPayload = null;
    standings = null;
    const { container } = render(<FitnessMomentum />);
    expect(container.querySelectorAll('.fitness-momentum__hero--skel')).toHaveLength(2);
    expect(container.querySelector('button.fitness-momentum__rail')).toBeNull();
  });
});

it('settles missing sessions, retry and refresh failure without leaking cached riders', async () => {
  localStorage.clear();
  info.mockClear();
  sessionsPayload = null;
  rosterOverride = [];
  const view = render(<FitnessMomentum />);
  try {
    failed = true;
    view.rerender(<FitnessMomentum />);
    fireEvent.click(view.getByText('Retry'));
    expect(retry).toHaveBeenCalledWith('sessions');
    failed = false;
    sessionsPayload = { sessions };
    rosterOverride = [{ id: 'user_1', name: 'First' }];
    view.rerender(<FitnessMomentum />);
    expect(view.getByText('First')).toBeTruthy();
    failed = true;
    view.rerender(<FitnessMomentum />);
    expect(view.getByText('First')).toBeTruthy();
    expect(view.getByText(/Couldn’t refresh/)).toBeTruthy();
    view.unmount();
    failed = false;
    sessionsPayload = null;
    rosterOverride = [{ id: 'next', name: 'Next' }];
    const next = render(<FitnessMomentum />);
    expect(next.queryByText('First')).toBeNull();
    expect(next.container.querySelector('.fitness-momentum__hero--skel')).toBeTruthy();
    await waitFor(() => expect(info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({ outcome: 'failed' })));
  } finally { rosterOverride = undefined; failed = false; }
});

it('settles an empty answer once and only draws the current roster when it arrives later', () => {
  localStorage.clear();
  info.mockClear();
  rosterOverride = [];
  sessionsPayload = null;
  const view = render(<FitnessMomentum />);
  try {
    expect(view.container.querySelectorAll('.fitness-momentum__card')).toHaveLength(4);
    sessionsPayload = { sessions: [] };
    view.rerender(<FitnessMomentum />);
    expect(view.container.querySelector('.ds-slot--empty')).toBeTruthy();
    expect(view.container.querySelector('.fitness-momentum__card')).toBeNull();
    expect(info.mock.calls.filter(([event]) => event === 'ui.loading.complete')).toEqual([
      ['ui.loading.complete', expect.objectContaining({ componentId: 'FitnessMomentum', regionId: 'sessions',
        waitType: 'api', outcome: 'empty', missing: false, visibleMs: 0 })],
    ]);
    rosterOverride = [{ id: 'user_1', name: 'First' }];
    view.rerender(<FitnessMomentum />);
    expect(view.getByText('First')).toBeTruthy();
    rosterOverride = [{ id: 'user_2', name: 'Second' }];
    view.rerender(<FitnessMomentum />);
    expect(view.queryByText('First')).toBeNull();
    expect(view.getByText('Second')).toBeTruthy();
  } finally { rosterOverride = undefined; }
});
