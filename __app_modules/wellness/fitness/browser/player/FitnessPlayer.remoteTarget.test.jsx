import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

const fixture = vi.hoisted(() => ({ presence: null, context: null, identity: null, duck: 1, cueAudio: null, videoVolume: null, playerHandle: null }));
vi.mock('../context/FitnessContext.jsx', () => ({ useFitness: () => fixture.context, useFitnessContext: () => fixture.context, useFitnessSelector: (select) => select(fixture.context) }));
vi.mock('../identity/useIdentity.js', () => ({ useIdentity: () => fixture.identity }));
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => true }));
vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async () => ({})),
  DaysideMediaPath: (path) => path,
  DaysideImagePath: (path) => path,
}));
vi.mock('@/lib/logging/Logger.js', () => {
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn() };
  logger.child = () => logger;
  return { default: () => logger, getLogger: () => logger };
});
// Playback is the external boundary: expose the actual player's autoplay decision
// without loading streaming media, and use its advance callback for item changes.
vi.mock('../../../../media/media-library/browser/playback.mjs', () => ({
  Player: React.forwardRef(({ play, advance, onProgress, onMediaRef }, ref) => {
    fixture.onMediaRef = onMediaRef;
    fixture.play = play;
    React.useImperativeHandle(ref, () => fixture.playerHandle, [fixture.playerHandle]);
    return (
    <div data-testid="playback" data-autoplay={String(play.autoplay)} data-content-id={play.contentId}>
      <button onClick={advance}>Advance playback</button>
      <button onClick={() => onProgress({ currentTime: 1, duration: 600, paused: false })}>Playback progress</button>
    </div>
  );
  }),
}));
vi.mock('../../../../../__capabilities/playback/browser/controller.mjs', () => ({
  usePlayerController: () => ({ seek: vi.fn(), getCurrentTime: () => 0, getDuration: () => 600, pause: vi.fn(), play: vi.fn() }),
}));
vi.mock('../../../../../__capabilities/screen-host/browser/data.mjs', () => ({ useScreenDataRefetch: () => null }));
// These panels own unrelated chart/demo dependencies, including recharts. The real
// FitnessPlayer, pause arbiter, progress enforcer, frame, and UnlockPrompt stay live.
vi.mock('./FitnessSidebar.jsx', () => ({ default: () => null }));
vi.mock('./FitnessPlayerFooter.jsx', () => ({ default: React.forwardRef(() => null) }));
// Keep the real cycling lock, resolver and unlock control; isolate only the unused demo.
vi.mock('../widgets/CycleChallengeDemo/CycleChallengeDemo.jsx', () => ({ default: () => null }));
// No overlay app is open; avoid initializing the unrelated widget registry.
vi.mock('./FitnessModuleContainer.jsx', () => ({ default: () => null }));
vi.mock('./overlays/GovernanceAudioPlayer.jsx', () => ({
  default: ({ trackKey }) => <audio aria-label={`Governance cue ${trackKey}`} />,
}));
vi.mock('../widgets/FitnessChart/index.jsx', () => ({ default: () => null }));
vi.mock('./SessionCameraCapture.jsx', () => ({ default: () => null }));
vi.mock('../hooks/fitness/usePlayerFrameCapture.js', () => ({ default: () => {} }));
vi.mock('../hooks/fitness/useRenderProfiler.js', () => ({ useRenderProfiler: () => {} }));
vi.mock('../hooks/fitness/useContentMode.js', () => ({ default: () => ({ resolved: true, captureDisabled: false, studyUx: false }) }));
vi.mock('../components/useMediaAmplifier.js', () => ({ useMediaAmplifier: (el) => { fixture.amplified = el; } }));
// The screen's mix: the remote's volume buttons step the same channel the phone's do (Master).
vi.mock('../../../../../__capabilities/audio-mix/browser/public.js', async (importOriginal) => ({
  ...(await importOriginal()),
  useAudioChannel: (channel) => fixture.channels?.[channel] ?? { level: null, step: vi.fn() },
}));
// Cue element is the browser-media boundary; the real duck hook owns volume changes.
vi.mock('./hooks/audioCuePlayer.js', () => ({
  installCueAudioUnlock: () => () => {},
  getCueAudioElement: () => fixture.cueAudio,
  isCueAudioUnlocked: () => true,
}));

import FitnessPlayer from './FitnessPlayer.jsx';
import { __resetPresenceGateStore } from '../hooks/usePresenceGate.js';
import { getPlaybackTarget } from '../lib/remoteButtons/remotePlaybackTarget.js';
import { requestPlaybackFullscreen, getPlaybackFullscreen } from '../../../../../__capabilities/playback/browser/playback-fit.mjs';

// The garage player's own controls, as a remote reaches them (registerPlaybackTarget):
// the Bluetooth remote's buttons, and the phone's D-pad and Back through the
// cast receiver. A phone press must say when it did nothing.
const ITEM = { id: 'episode-1', plex: '1001', contentId: 'plex:1001', title: 'Episode', duration: 600, mediaUrl: '/test/e1.mp4' };
const UNGOVERNED = { isGoverned: false, status: null, videoLocked: false, challenge: null, deadline: null, requirements: [] };
const node = (viewportRef, item = ITEM) => <MemoryRouter><FitnessPlayer playQueue={[item]} setPlayQueue={vi.fn()} viewportRef={viewportRef} /></MemoryRouter>;
const viewport = (width, height) => ({ current: { getBoundingClientRect: () => ({ width, height, top: 0, left: 0, right: width, bottom: height }), clientWidth: width } });
const root = (container) => container.querySelector('.fitness-player');

beforeEach(() => {
  __resetPresenceGateStore();
  fixture.playerHandle = null;
  fixture.cueAudio = new EventTarget();
  fixture.cueAudio.play = vi.fn(async () => {});
  fixture.cueAudio.pause = vi.fn();
  fixture.channels = { master: { level: 100, step: vi.fn() } };
  fixture.identity = {
    registerUnlock: vi.fn(() => new Promise(() => {})), registerAdmin: vi.fn(() => new Promise(() => {})),
    clearUnlock: vi.fn(), unlockState: 'scanning', phase: 'normal',
  };
  fixture.context = {
    fitnessConfiguration: {},
    governanceState: UNGOVERNED, participantRoster: [], voiceMemos: [],
    voiceMemoOverlayState: { open: false }, participantDisplayMap: new Map(), zoneMetadata: {},
    activeHeartRateParticipants: [], zones: [], overlayApp: null, closeApp: vi.fn(),
    getDisplayName: (uid) => ({ displayName: uid }), pauseMusicPlayer: vi.fn(),
    setVideoPlayerPaused: vi.fn(), setGovernanceMedia: vi.fn(), setCurrentMedia: vi.fn(),
    trackRecentlyPlayed: vi.fn(), emitAppEvent: vi.fn(), setCaptureDisabled: vi.fn(), registerVideoPlayer: vi.fn(),
  };
});
afterEach(() => { cleanup(); __resetPresenceGateStore(); });

describe('FitnessPlayer as a remote playback target', () => {
  it('hands its Player what home says the item is, for the session report', () => {
    const block = { terms: { unit: 'lesson' }, relations: { credits: [] }, art: { shape: 'landscape' } };
    render(node(undefined, { ...ITEM, ...block }));
    expect(fixture.play).toMatchObject({ contentId: 'plex:1001', ...block });
  });

  // The phone's Fullscreen reaches the player through playbackFullscreen (offer/request).
  it('offers its fullscreen and turns it on and off (sidebar and footer go, then come back)', () => {
    const { container } = render(node());
    expect(root(container).className).toContain('mode-normal');
    expect(getPlaybackFullscreen()).toBe(false);
    let applied;
    act(() => { applied = requestPlaybackFullscreen(true); });
    expect(applied).toBe('applied');
    expect(root(container).className).toContain('mode-fullscreen');
    expect(getPlaybackFullscreen()).toBe(true);
    act(() => { applied = requestPlaybackFullscreen(false); });
    expect(applied).toBe('applied');
    expect(root(container).className).toContain('mode-normal');
  });

  // Off while already in the normal layout is no change to refuse: it is where it was asked to be.
  it('fullscreen off while already normal is applied, even on a screen too short for the sidebar layout', () => {
    const { container } = render(node(viewport(1920, 960)));
    expect(root(container).className).toContain('mode-normal');
    let result;
    act(() => { result = requestPlaybackFullscreen(false); });
    expect(result).toBe('applied');
  });

  it('does not claim to leave fullscreen on a screen too short for the sidebar layout (it would snap back)', () => {
    // 1920 x 960 with the 250 px sidebar: a 939 px video leaves a 2 % footer.
    const { container } = render(node(viewport(1920, 960)));
    let result;
    act(() => { result = requestPlaybackFullscreen(true); });
    expect(result).toBe('applied');
    act(() => { result = requestPlaybackFullscreen(false); });
    expect(result).toBe('layout');
    expect(root(container).className).toContain('mode-fullscreen');
  });

  it('a volume step moves the screen Master (as the phone does), as a key press; false with no mix', () => {
    render(node());
    expect(getPlaybackTarget().volumeUp()).toBe(true);
    expect(fixture.channels.master.step).toHaveBeenCalledWith(1, 'local-key');
    expect(getPlaybackTarget().volumeDown()).toBe(true);
    expect(fixture.channels.master.step).toHaveBeenLastCalledWith(-1, 'local-key');
    cleanup();
    fixture.channels = {};
    render(node());
    expect(getPlaybackTarget().volumeDown()).toBe(false);
  });

  it('play/pause says when the workout has the video locked, or no video is up', () => {
    render(node());
    expect(getPlaybackTarget().playPause()).toBe('no-player');
    cleanup();
    fixture.context.governanceState = { ...UNGOVERNED, isGoverned: true, videoLocked: true };
    render(node());
    expect(getPlaybackTarget().playPause()).toBe('governed');
  });

  describe("Play anyway: the player asks for the governance_bypass fingerprint on a remote's word", () => {
    const LOCKED = { ...UNGOVERNED, isGoverned: true, videoLocked: true };
    const withLock = () => { fixture.context.fitnessConfiguration = { locks: { governance_bypass: ['parent'] } }; fixture.context.governanceState = LOCKED; };

    it('a matched finger lifts the lock for this video and answers granted', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => Promise.resolve({ matched: true, userId: 'parent' }));
      render(node());
      expect(getPlaybackTarget().playIsGoverned()).toBe(true);
      let verdict;
      await act(async () => { verdict = await getPlaybackTarget().requestGovernanceOverride(); });
      expect(fixture.identity.registerUnlock).toHaveBeenCalledWith('governance_bypass');
      expect(verdict).toMatchObject({ granted: true, userId: 'parent' });
      expect(getPlaybackTarget().playIsGoverned()).toBe(false);
    });

    it('a finger that does not match leaves it locked and answers denied', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => Promise.resolve({ matched: false, reason: 'denied' }));
      render(node());
      let verdict;
      await act(async () => { verdict = await getPlaybackTarget().requestGovernanceOverride(); });
      expect(verdict).toMatchObject({ granted: false, reason: 'denied' });
      expect(getPlaybackTarget().playIsGoverned()).toBe(true);
    });

    it('with no governance_bypass lock configured, nothing is asked and nothing is lifted', async () => {
      fixture.context.governanceState = LOCKED;
      render(node());
      let verdict;
      await act(async () => { verdict = await getPlaybackTarget().requestGovernanceOverride(); });
      expect(verdict).toMatchObject({ granted: false, reason: 'no-lock' });
      expect(fixture.identity.registerUnlock).not.toHaveBeenCalled();
    });

    it('a video that is not locked is not asked about', async () => {
      fixture.context.fitnessConfiguration = { locks: { governance_bypass: ['parent'] } };
      render(node());
      let verdict;
      await act(async () => { verdict = await getPlaybackTarget().requestGovernanceOverride(); });
      expect(verdict).toMatchObject({ granted: false, reason: 'not-governed' });
      expect(fixture.identity.registerUnlock).not.toHaveBeenCalled();
    });

    it('while the finger is awaited the prompt says it is a Play anyway, and nothing says the lock is lifted', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => new Promise(() => {}));
      render(node());
      act(() => { void getPlaybackTarget().requestGovernanceOverride(); });
      expect(await screen.findByText(/Play anyway/)).toBeTruthy();
      expect(screen.queryByTestId('governance-override-badge')).toBeNull();
    });

    it('a matched finger puts the "lock lifted" badge up, for that video only', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => Promise.resolve({ matched: true, userId: 'parent' }));
      const next = { ...ITEM, id: 'episode-2', plex: '1002', contentId: 'plex:1002' };
      render(<MemoryRouter><FitnessPlayer playQueue={[ITEM, next]} setPlayQueue={vi.fn()} /></MemoryRouter>);
      expect(screen.queryByTestId('governance-override-badge')).toBeNull();
      await act(async () => { await getPlaybackTarget().requestGovernanceOverride(); });
      expect(screen.getByTestId('governance-override-badge').textContent).toMatch(/lock lifted/i);
      fireEvent.click(screen.getByText('Advance playback'));
      expect(screen.queryByTestId('governance-override-badge')).toBeNull();
    });

    it('a finger that does not match puts no badge up', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => Promise.resolve({ matched: false, reason: 'denied' }));
      render(node());
      await act(async () => { await getPlaybackTarget().requestGovernanceOverride(); });
      expect(screen.queryByTestId('governance-override-badge')).toBeNull();
    });

    it('the override covers that one video: a different item is locked again', async () => {
      withLock();
      fixture.identity.registerUnlock = vi.fn(() => Promise.resolve({ matched: true, userId: 'parent' }));
      const next = { ...ITEM, id: 'episode-2', plex: '1002', contentId: 'plex:1002' };
      render(<MemoryRouter><FitnessPlayer playQueue={[ITEM, next]} setPlayQueue={vi.fn()} /></MemoryRouter>);
      await act(async () => { await getPlaybackTarget().requestGovernanceOverride(); });
      expect(getPlaybackTarget().playIsGoverned()).toBe(false);
      fireEvent.click(screen.getByText('Advance playback'));
      expect(fixture.play.contentId).toBe('plex:1002');
      expect(getPlaybackTarget().playIsGoverned()).toBe(true);
    });
  });

  it('play/pause runs the player when one is up', () => {
    fixture.playerHandle = { toggle: vi.fn(), getMediaElement: () => null };
    render(node());
    expect(getPlaybackTarget().playPause()).toBe('toggle');
    expect(fixture.playerHandle.toggle).toHaveBeenCalledTimes(1);
  });

  it('a video element the Player mounts reaches the mix binding at once, not on the next element poll', () => {
    vi.useFakeTimers();
    try {
      fixture.playerHandle = { toggle: vi.fn(), getMediaElement: () => null };
      fixture.amplified = null;
      render(node());
      const el = document.createElement('video');
      act(() => { fixture.onMediaRef?.(el); });
      expect(fixture.amplified).toBe(el);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers its own Back (close)', () => {
    render(node());
    expect(typeof getPlaybackTarget().close).toBe('function');
  });
});
