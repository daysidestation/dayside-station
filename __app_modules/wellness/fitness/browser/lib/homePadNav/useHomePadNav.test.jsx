import React, { useRef } from 'react';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The home view as the garage draws it: Momentum's cards (a reward badge on a
// face, a Silver rail at each foot) and the headline's gem chip, inside a root
// driven by useHomePadNav. Layout is stubbed (jsdom draws nothing).
const sessions = [{
  startTime: Date.now() - 3_600_000,
  totalRings: 300,
  participants: { kid_a: { displayName: 'Kid A', rings: 300, zoneMinutes: { active: 20 } } },
}];
const learner = id => ({ learnerId: id, name: id, available: 5 });
const view = { mode: 'live', learners: [learner('kid_a'), learner('kid_b')], contests: [], goals: [] };
vi.mock('../../../../../../__capabilities/screen-host/browser/data/useScreenData.js', () => ({
  useScreenDataState: () => ({ data: { sessions, total: 1 } }), useScreenDataRefetch: () => vi.fn(),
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

import { FitnessRewardsContext } from '../../player/overlays/WorkoutCoinCeremony.jsx';
import FitnessMomentum from '../../widgets/FitnessMomentum/FitnessMomentum.jsx';
import { useHomePadNav } from './useHomePadNav.js';

function Home({ active = true, children = null }) {
  const ref = useRef(null);
  useHomePadNav({ rootRef: ref, active });
  return <div ref={ref}><FitnessRewardsContext.Provider value={{ view }}><FitnessMomentum /></FitnessRewardsContext.Provider>{children}</div>;
}

// A role="dialog" overlay WITHOUT aria-modal that hears keys itself (window,
// capture), mounted after home: the workout coin ceremony's shape.
function Ceremony({ onKey }) {
  React.useEffect(() => {
    const h = (e) => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); e.stopPropagation(); onKey(e.key); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onKey]);
  return <div role="dialog" aria-label="Workout coins" className="ceremony" />;
}

// A focusable strip that is not a pad stop (the footer's long-press device strip).
const SkipStrip = () => <div className="skip-strip" role="button" tabIndex={0} data-pad-skip="">devices</div>;

// A scrolling list of pad rows (the session list's shape).
const List = () => (
  <div className="pad-list" style={{ overflowY: 'auto' }}>
    {[0, 1, 2].map((i) => <div key={i} className="pad-row" data-pad-target="" tabIndex={-1}>row {i}</div>)}
  </div>
);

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
  if (el.classList?.contains('skip-strip')) return at(60, 700, 400, 60);
  if (el.classList?.contains('pad-list')) return at(1000, 600, 200, 120);
  if (el.classList?.contains('pad-row')) {
    const i = [...el.parentElement.children].indexOf(el);
    return at(1000, 600 + i * 60, 200, 50);
  }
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

  it('the first arrow lands a ring on a badge; arrows then move between badge and Silver rail', () => {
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

  it('a role="dialog" overlay without aria-modal owns the keys: Enter reaches it, nothing on home moves or activates', async () => {
    const heard = vi.fn();
    const Scene = ({ up }) => <><Home />{up && <Ceremony onKey={heard} />}</>;
    const { rerender } = render(<Scene up={false} />);
    key('ArrowDown');
    expect(document.activeElement).toBe(badges()[0]);
    rerender(<Scene up />);
    await waitFor(() => expect(ringed()).toEqual([])); // within a frame
    key('ArrowRight');
    expect(document.activeElement).toBe(badges()[0]);
    key('Enter');
    expect(heard).toHaveBeenCalledWith('Enter');
    expect(document.querySelector('[aria-label^="Reward for"]')).toBeNull();
  });

  it('an arrow reclaims focus from a focusable non-target on home (a tap on the device strip)', () => {
    render(<Home><SkipStrip /></Home>);
    const strip = document.querySelector('.skip-strip');
    fireEvent.pointerDown(strip);
    strip.focus();
    key('ArrowUp');
    expect(document.activeElement).toBe(rails()[0]);
    expect(ringed()).toEqual([rails()[0]]);
  });

  it('a touch tap after pad use hides the ring; the next key brings it back where the tap was', () => {
    render(<Home />);
    key('ArrowDown');
    expect(ringed()).toEqual([badges()[0]]);
    fireEvent.pointerDown(rails()[1]);
    expect(document.activeElement).toBe(rails()[1]);
    expect(ringed()).toEqual([]);
    key('ArrowLeft');
    expect(ringed()).toEqual([rails()[1]]);
  });

  it('coming back from the player: focus may return, the ring only if it was on when home was left', async () => {
    const { rerender } = render(<Home />);
    key('ArrowDown'); // the pad was used once, then a child tapped
    fireEvent.pointerDown(rails()[1]);
    rerender(<Home active={false} />);
    document.activeElement.blur();
    rerender(<Home active />);
    await waitFor(() => expect(document.activeElement).toBe(rails()[1]));
    expect(ringed()).toEqual([]);

    key('ArrowLeft');
    expect(ringed()).toEqual([rails()[1]]);
    rerender(<Home active={false} />);
    expect(ringed()).toEqual([]);
    rerender(<Home active />);
    await waitFor(() => expect(ringed()).toEqual([rails()[1]]));
  });

  it('a held Enter (key repeat) presses once, not again', () => {
    render(<Home />);
    key('ArrowDown');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { document.activeElement.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.querySelector('[aria-label^="Reward for"]')).toBeNull();
  });

  it('moving inside a scrolling list scrolls only that list, never with scrollIntoView', () => {
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    render(<Home><List /></Home>);
    const rows = [...document.querySelectorAll('.pad-row')];
    fireEvent.pointerDown(rows[1]);
    key('ArrowDown');
    expect(ringed()).toEqual([rows[1]]);
    expect(document.querySelector('.pad-list').scrollTop).toBe(0); // already in view: nothing moves
    key('ArrowDown');
    expect(document.activeElement).toBe(rows[2]);
    expect(document.querySelector('.pad-list').scrollTop).toBe(50); // row 2 ends 50px past the list
    expect(into).not.toHaveBeenCalled();
    delete Element.prototype.scrollIntoView;
  });

  it('a list that covers its edges (scroll-padding) shows the whole row clear of them', () => {
    render(<Home><List /></Home>);
    const list = document.querySelector('.pad-list');
    list.style.scrollPaddingBottom = '32px';
    const rows = [...document.querySelectorAll('.pad-row')];
    fireEvent.pointerDown(rows[1]);
    key('ArrowDown');
    list.scrollTop = 0; // rows are drawn at fixed places here: measure the next step alone
    key('ArrowDown');
    expect(document.activeElement).toBe(rows[2]);
    expect(list.scrollTop).toBe(82); // 50px past the list, and the 32px it covers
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

    it('the pad reclaims focus from a focusable non-target the same way the keyboard does', () => {
      render(<Home><SkipStrip /></Home>);
      frame();
      const strip = document.querySelector('.skip-strip');
      fireEvent.pointerDown(strip);
      strip.focus();
      press(12);
      expect(document.activeElement).toBe(rails()[0]);
      expect(ringed()).toEqual([rails()[0]]);
    });
  });
});
