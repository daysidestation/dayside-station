import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

const fixture = vi.hoisted(() => ({ presence: null, context: null, identity: null, duck: 1, cueAudio: null, videoVolume: null, playerHandle: null, progress: { currentTime: 1, duration: 600 } }));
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
vi.mock('../../../../media/media/browser/playback.mjs', () => ({
  Player: React.forwardRef(({ play, advance, onProgress }, ref) => {
    React.useImperativeHandle(ref, () => fixture.playerHandle, [fixture.playerHandle]);
    return (
    <div data-testid="playback" data-autoplay={String(play.autoplay)} data-content-id={play.contentId}>
      <button onClick={advance}>Advance playback</button>
      <button onClick={() => onProgress({ ...fixture.progress, paused: false })}>Playback progress</button>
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
vi.mock('../components/useMediaAmplifier.js', () => ({ useMediaAmplifier: () => ({ boostLevel: 1, setBoost: vi.fn() }) }));
vi.mock('../nav/useFitnessVolumeControls.js', () => ({ useFitnessVolumeControls: () => ({ videoVolume: fixture.videoVolume }) }));
// Cue element is the browser-media boundary; the real duck hook owns volume changes.
vi.mock('./hooks/audioCuePlayer.js', () => ({
  installCueAudioUnlock: () => () => {},
  getCueAudioElement: () => fixture.cueAudio,
  isCueAudioUnlocked: () => true,
}));


import FitnessPlayer from './FitnessPlayer.jsx';
import { DaysideAPI } from '@/lib/api.mjs';

// A reward item must never inherit the PREVIOUS item's progress: a tick between
// the item change and the new media's first progress callback used to POST the
// old >= 90% against the new contentId and complete an unwatched claim.
const A = { id: 'episode-1', plex: '1001', contentId: 'plex:1001', title: 'A', duration: 600, mediaUrl: '/test/a.mp4' };
const B = { id: 'episode-2', plex: '1002', contentId: 'plex:1002', title: 'B', duration: 600, mediaUrl: '/test/b.mp4',
  reward: { childId: 'child-a', schoolDay: '2026-12-16' } };
const completeCalls = () => DaysideAPI.mock.calls.filter(([url]) => String(url).includes('reward-episodes'));
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async () => ({}));
  fixture.progress = { currentTime: 1, duration: 600 };
  fixture.playerHandle = null;
  fixture.cueAudio = new EventTarget();
  fixture.cueAudio.play = vi.fn(async () => {});
  fixture.cueAudio.pause = vi.fn();
  fixture.videoVolume = { volume: 1, volumeRef: { current: 1 }, setDuck: () => {} };
  fixture.identity = { registerUnlock: vi.fn(() => new Promise(() => {})), registerAdmin: vi.fn(() => new Promise(() => {})), clearUnlock: vi.fn(), unlockState: 'scanning', phase: 'normal' };
  fixture.context = {
    fitnessConfiguration: {}, governanceState: { isGoverned: false, status: null, videoLocked: false, challenge: null, deadline: null, requirements: [] },
    participantRoster: [], voiceMemos: [], voiceMemoOverlayState: { open: false }, participantDisplayMap: new Map(), zoneMetadata: {},
    activeHeartRateParticipants: [], zones: [], overlayApp: null, closeApp: vi.fn(),
    getDisplayName: (uid) => ({ displayName: uid }), pauseMusicPlayer: vi.fn(),
    setVideoPlayerPaused: vi.fn(), setGovernanceMedia: vi.fn(), setCurrentMedia: vi.fn(),
    trackRecentlyPlayed: vi.fn(), emitAppEvent: vi.fn(), setCaptureDisabled: vi.fn(), registerVideoPlayer: vi.fn(),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('FitnessPlayer reward completion', () => {
  it('does not report the previous item\'s progress for a new reward item', async () => {
    render(<MemoryRouter><FitnessPlayer playQueue={[A, B]} setPlayQueue={vi.fn()} /></MemoryRouter>);
    await waitFor(() => expect(screen.getByTestId('playback').getAttribute('data-content-id')).toBe('plex:1001'));
    fixture.progress = { currentTime: 570, duration: 600 };
    fireEvent.click(screen.getByText('Playback progress'));
    fireEvent.click(screen.getByText('Advance playback'));
    await waitFor(() => expect(screen.getByTestId('playback').getAttribute('data-content-id')).toBe('plex:1002'));
    await tick();
    expect(completeCalls()).toHaveLength(0);
    fireEvent.click(screen.getByText('Playback progress')); // real progress for B, 95%
    await tick();
    expect(completeCalls()).toHaveLength(1);
    expect(completeCalls()[0][1]).toMatchObject({ episodeId: 'plex:1002' });
  });
});
