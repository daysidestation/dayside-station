import React, { useRef } from 'react';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The home view as the garage draws it: Momentum's cards (a reward badge on a
// face, a gem rail at each foot) and the headline's gem chip, inside a root
// driven by useHomePadNav. Layout is stubbed (jsdom draws nothing).
const sessions = [{
  startTime: Date.now() - 3_600_000,
  totalRings: 300,
  participants: { kid_a: { displayName: 'Kid A', rings: 300, zoneMinutes: { active: 20 } } },
}];
const learner = (id) => ({ learnerId: id, learnerName: id, silver: 5, weekRings: 0, gems: [{ area: 'move', held: 1, color: '#1e88e5' }] });
const STANDINGS = { mode: 'live', learners: [learner('kid_a'), learner('kid_b')] };
vi.mock('../../../../../../__capabilities/screen-host/browser/data/useScreenData.js', () => ({
  useScreenData: (key) => (key === 'standings' ? STANDINGS : { sessions, total: 1 }),
}));
vi.mock('../../useFitnessScreen.js', () => ({
  useFitnessScreen: () => ({
    roster: [{ id: 'kid_a', name: 'Kid A' }, { id: 'kid_b', name: 'Kid B' }],
    householdLabel: 'Household',
    compareWeeks: 4,
    zoneRingRates: { active: 1, warm: 2, hot: 3, fire: 5 },
  }),
}));
let rewardByChild = {};
vi.mock('../../widgets/FitnessMomentum/reward/useRewardEpisodes.js', () => ({
  useRewardEpisodes: () => ({ byChild: rewardByChild, refresh: () => {} }),
}));
// The real flow is a modal dialog that focuses its first choice.
vi.mock('../../widgets/FitnessMomentum/reward/RewardEpisodeFlow.jsx', () => ({
  default: ({ child, onClose }) => (
    <div role="dialog" aria-modal="true" aria-label={`Reward for ${child.name}`}>
      <button type="button" className="flow-first" autoFocus>Watch</button>
      <button type="button" className="flow-close" onClick={onClose}>Shut</button>
    </div>
  ),
}));

import FitnessMomentum from '../../widgets/FitnessMomentum/FitnessMomentum.jsx';
import { useHomePadNav } from './useHomePadNav.js';

function Home({ active = true }) {
  const ref = useRef(null);
  useHomePadNav({ rootRef: ref, active });
  return <div ref={ref}><FitnessMomentum /></div>;
}

// Where each target is drawn: cards 400px apart; badge on the face, rail at the foot.
function layout(el) {
  const cards = [...document.querySelectorAll('.fitness-momentum__card')];
  const card = el.closest?.('.fitness-momentum__card');
  const i = Math.max(0, cards.indexOf(card));
  const at = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top });
  if (el.classList?.contains('reward-badge')) return at(100 + i * 400, 100, 40, 40);
  if (el.classList?.contains('fitness-momentum__rail')) return at(60 + i * 400, 500, 200, 50);
  if (el.classList?.contains('fitness-momentum__gems-chip')) return at(900, 10, 300, 40);
  if (el.closest?.('[role="dialog"]')) return at(400, 300, 100, 40);
  return at(0, 0, 0, 0);
}

const key = (k) => fireEvent.keyDown(document.activeElement || document.body, { key: k });
const ringed = () => [...document.querySelectorAll('[data-pad-focus]')];
const badges = () => [...document.querySelectorAll('button.reward-badge')];
const rails = () => [...document.querySelectorAll('button.fitness-momentum__rail')];

describe('useHomePadNav — the garage home view by pad', () => {
  let rectSpy;
  beforeEach(() => {
    localStorage.clear();
    rewardByChild = { kid_a: { childId: 'kid_a', state: 'available' }, kid_b: { childId: 'kid_b', state: 'claimed' } };
    rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() { return layout(this); });
  });
  afterEach(() => { rectSpy.mockRestore(); document.activeElement?.blur?.(); });

  it('shows no ring before the first key, even after a touch tap; the tap moves focus there', () => {
    render(<Home />);
    expect(ringed()).toEqual([]);
    fireEvent.pointerDown(rails()[1]);
    expect(document.activeElement).toBe(rails()[1]);
    expect(ringed()).toEqual([]);
  });

  it('the first arrow lands a ring on a badge; arrows then move between badge and gem rail', () => {
    render(<Home />);
    key('ArrowDown');
    expect(ringed()).toEqual([badges()[0]]);
    expect(document.activeElement).toBe(badges()[0]);
    key('ArrowDown');
    expect(document.activeElement).toBe(rails()[0]);
    expect(ringed()).toEqual([rails()[0]]);
    key('ArrowRight');
    expect(document.activeElement).toBe(rails()[1]);
    key('ArrowUp');
    expect(document.activeElement).toBe(badges()[1]);
    key('ArrowUp');
    expect(document.activeElement.classList.contains('fitness-momentum__gems-chip')).toBe(true);
  });

  it('after a tap, the first arrow rings the tapped target rather than jumping', () => {
    render(<Home />);
    fireEvent.pointerDown(rails()[1]);
    key('ArrowLeft');
    expect(ringed()).toEqual([rails()[1]]);
    key('ArrowLeft');
    expect(ringed()).toEqual([rails()[0]]);
  });

  it('Enter on a badge opens the reward flow; B/Escape on home does nothing', () => {
    render(<Home />);
    key('ArrowDown');
    key('Escape');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(badges()[0]);
    key('Enter');
    expect(document.querySelector('[role="dialog"]').getAttribute('aria-label')).toBe('Reward for Kid A');
  });

  it('is suspended while the flow is open, and gives focus back to the badge on close', async () => {
    render(<Home />);
    key('ArrowRight');
    key('ArrowRight');
    expect(document.activeElement).toBe(badges()[1]);
    key('Enter');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the flow is up for a while
    const dialog = document.querySelector('[role="dialog"]');
    dialog.querySelector('.flow-first').focus();
    // Home neither moves nor claims the key while the flow owns input.
    const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(dialog.querySelector('.flow-first'));
    expect(ringed()).toEqual([]);
    fireEvent.click(dialog.querySelector('.flow-close'));
    await waitFor(() => expect(document.activeElement).toBe(badges()[1]));
    expect(ringed()).toEqual([badges()[1]]);
  });

  it('does nothing while inactive (the player or another view owns the keys)', () => {
    render(<Home active={false} />);
    const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(ringed()).toEqual([]);
  });

  describe('gamepad', () => {
    let frames;
    let pads;
    const original = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    const pad = (pressed) => ({ id: 'pad', index: 0, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })), axes: [0, 0] });
    const frame = () => act(() => { const run = frames; frames = []; run.forEach((fn) => fn(0)); });
    const press = (button) => { pads = [pad([button])]; frame(); pads = [pad([])]; frame(); };
    beforeEach(() => {
      frames = [];
      pads = [pad([])];
      vi.stubGlobal('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      if (original) Object.defineProperty(navigator, 'getGamepads', original);
      else delete navigator.getGamepads;
    });

    it('D-pad moves the ring and A opens the flow; the pad is ignored by home while the flow is open', () => {
      render(<Home />);
      frame(); // first poll: nothing held
      press(13); // down: lands on the first badge
      expect(ringed()).toEqual([badges()[0]]);
      press(13);
      expect(document.activeElement).toBe(rails()[0]);
      press(12);
      expect(document.activeElement).toBe(badges()[0]);
      press(0);
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      dialog.querySelector('.flow-first').focus();
      press(15);
      press(1);
      expect(document.activeElement).toBe(dialog.querySelector('.flow-first'));
      expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    });
  });
});
