/**
 * The powerdown sound of the emergency lockdown: it plays through the mix as
 * the safety asset `emergency.powerdown` (level 100, ignores Master and mute)
 * when a hold-to-confirm actually commits the lock, never while someone is
 * merely holding, and stops when the lock is released.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';

class FakeAudio extends EventTarget {
  constructor(src = '') { super(); this.src = src; this.volume = 1; this.muted = false; this.paused = true; this.duration = Number.NaN; this.plays = 0; }
  play() { this.paused = false; this.plays += 1; return Promise.resolve(); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}

const cue = vi.hoisted(() => ({ element: null }));

vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(),
  DaysideMediaPath: (p) => p,
  DaysideImagePath: (p) => p,
}));
vi.mock('@/services/WebSocketService.js', () => ({
  wsService: { subscribe: vi.fn(() => () => {}) },
}));
vi.mock('../hooks/audioCuePlayer.js', () => ({
  getCueAudioElement: () => cue.element,
  primeCueAudio: vi.fn(),
  isCueAudioUnlocked: () => true,
}));
vi.mock('../../context/FitnessContext.jsx', () => ({
  __esModule: true,
  useFitness: () => ({ fitnessConfiguration: {}, userCollections: { all: [] } }),
  useFitnessSelector: (select) => select({ fitnessConfiguration: {}, userCollections: { all: [] } }),
  shallowEqualSelection: (a, b) => a === b,
}));

import { DaysideAPI } from '@/lib/api.mjs';
import EmergencyLockdownOverlay from './EmergencyLockdownOverlay.jsx';
import { IdentityProvider } from '../../identity/IdentityProvider.jsx';
import { __resetBindingsForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { __resetCueOwnersForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/playCue.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __setMixLoggerForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js';
import { gainFromLevel } from '../../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../../audio/fitnessMixDeclaration.js';

const SOUND = 'fitness/ux/powerdown.mp3';
const ORIGINAL_SEARCH = window.location.search;
function setSearch(s) { window.history.replaceState({}, '', `${window.location.pathname}${s}`); }

// Master at 0 and muted: a safety sound must still be heard at its own level.
function silentMaster() {
  getMixStore().setView({
    deviceId: 'screen-a', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
    channels: {
      master: { level: 0, muted: true }, video: { level: 90, muted: false }, music: { level: 90, muted: false },
      background: { level: 25, muted: false }, effects: { level: 100, muted: false }, games: { level: 60, muted: false },
    },
  }, { authoritative: true });
}

function renderAt(phase) {
  setSearch(`?emergency=${phase}`);
  return render(<IdentityProvider><EmergencyLockdownOverlay sound={SOUND} /></IdentityProvider>);
}

async function holdToCommit(container) {
  const confirm = container.querySelector('.emergency-confirm');
  act(() => { fireEvent.pointerDown(confirm); });
  await act(async () => { vi.advanceTimersByTime(3100); });
}

describe('EmergencyLockdownOverlay: the powerdown sound', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    cue.element = new FakeAudio();
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    __resetCueOwnersForTests();
    __setMixLoggerForTests({ debug() {}, info() {}, warn() {}, error() {} });
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    silentMaster();
    DaysideAPI.mockReset();
    DaysideAPI.mockImplementation(async (path) => {
      if (path.endsWith('/commit')) return { locked: true, lockedUntil: Math.floor(Date.now() / 1000) + 1800 };
      if (path.endsWith('/release')) return { released: true };
      return { locked: false };
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); setSearch(ORIGINAL_SEARCH); });

  it('plays nothing while someone is holding, then plays at the safety level when the lock commits, Master at 0', async () => {
    const { container } = renderAt('triggering');
    const confirm = container.querySelector('.emergency-confirm');
    act(() => { fireEvent.pointerDown(confirm); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(cue.element.plays).toBe(0);

    await act(async () => { vi.advanceTimersByTime(1100); });
    expect(container.querySelector('.emergency-overlay--locked')).not.toBeNull();
    expect(cue.element.plays).toBe(1);
    expect(cue.element.src).toBe(`/media/${SOUND}`);
    expect(cue.element.volume).toBeCloseTo(gainFromLevel(100), 5);
    expect(cue.element.muted).toBe(false);
    expect(getDuckManager().factorFor('video')).toBe(0.15);
  });

  it('a ceremony cancelled without a commit plays nothing', () => {
    const { container } = renderAt('triggering');
    act(() => { fireEvent.pointerDown(container.querySelector('.emergency-cancel')); });
    act(() => { vi.advanceTimersByTime(15000); });
    expect(container.querySelector('.emergency-overlay')).toBeNull();
    expect(cue.element.plays).toBe(0);
  });

  it('stops the sound and lifts its duck when the lock is released', async () => {
    const { container } = renderAt('triggering');
    await holdToCommit(container);
    expect(cue.element.paused).toBe(false);

    const locked = container.querySelector('.emergency-overlay--locked');
    act(() => { fireEvent.pointerDown(locked); });
    await act(async () => { vi.advanceTimersByTime(3100); });
    expect(container.querySelector('.emergency-overlay')).toBeNull();
    expect(cue.element.paused).toBe(true);
    expect(getDuckManager().factorFor('video')).toBe(1);
  });

  it('a screen that opens on a lock already in force stays silent', () => {
    const { container } = renderAt('locked');
    expect(container.querySelector('.emergency-overlay--locked')).not.toBeNull();
    expect(cue.element.plays).toBe(0);
  });
});
