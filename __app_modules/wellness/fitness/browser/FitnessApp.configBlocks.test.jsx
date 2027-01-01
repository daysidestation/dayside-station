// @vitest-environment dayside-dom
// Every top-level block of the fitness config reaches the code that uses it.
// The config is normalized by the real page; each test then checks what the
// real consumer does with the page's result. All values are invented.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ response: null, configuration: null, context: null, identity: null, cues: [], footerHeight: null }));

vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async path => (path === '/api/v1/fitness' ? structuredClone(h.response) : {})),
}));
// The real provider, noting the configuration the page hands it. `h.context`
// stands in for the live context where a test mounts one screen by itself.
vi.mock('./context/FitnessContext.jsx', async original => {
  const real = await original();
  const pick = hook => (...args) => (h.context ? h.context : hook(...args));
  return {
    ...real,
    FitnessProvider: props => { h.configuration = props.fitnessConfiguration; return <real.FitnessProvider {...props} />; },
    useFitness: pick(real.useFitness),
    useFitnessContext: pick(real.useFitnessContext),
    useFitnessSelector: (select, ...rest) => (h.context ? select(h.context) : real.useFitnessSelector(select, ...rest)),
  };
});
// Sound is the boundary: note each cue's asset and the URL it would load.
vi.mock('../../../../__capabilities/audio-mix/browser/public.js', async original => ({
  ...await original(), playCue: vi.fn(async (asset, { src }) => { h.cues.push([asset, src]); return { ended: true }; }),
}));
vi.mock('./identity/useIdentity.js', async original => {
  const real = await original();
  return { ...real, useIdentity: () => h.identity ?? real.useIdentity() };
});
// Parts of the player that read no config block under test.
vi.mock('../../../media/media-library/browser/playback.mjs', async original => ({
  ...await original(), Player: React.forwardRef(({ onProgress }, _ref) => <button onClick={() => onProgress({ currentTime: 1, duration: 600, paused: true })}>Pause</button>),
}));
vi.mock('./hooks/fitness/useContentMode.js', () => ({ default: () => ({ resolved: true, captureDisabled: true, studyUx: true }) }));
vi.mock('./player/FitnessSidebar.jsx', () => ({ default: () => null }));
vi.mock('./player/FitnessPlayerFooter.jsx', () => ({
  default: React.forwardRef(({ height, studyControls }, _ref) => { h.footerHeight = height; return <div>{studyControls}</div>; }),
}));

const { default: FitnessApp } = await import('./FitnessApp.jsx');
const { FitnessProvider, useFitnessContext } = await import('./context/FitnessContext.jsx');
const { IdentityProvider } = await import('./identity/IdentityProvider.jsx');
const { useIdentity } = await import('./identity/useIdentity.js');
const { default: WorkoutRunner } = await import('./widgets/FitnessInstruction/WorkoutRunner.jsx');
const { default: ReflexBall } = await import('./widgets/ReflexBall/ReflexBall.jsx');
const { default: FitnessPlayer } = await import('./player/FitnessPlayer.jsx');
const { getMixStore } = await import('../../../../__capabilities/audio-mix/browser/public.js');
const { wsService } = await import('@/services/WebSocketService.js');

const ZONES = [{ id: 'cool', name: 'Cool', min: 60 }, { id: 'active', name: 'Active', min: 120 }];
// As the station sends it: every block at the top level, none nested.
const BLOCKS = {
  _household: 'demo',
  screens: { home: { layout: { direction: 'row', children: [] } } },
  plex: {},
  users: { primary: [] },
  zones: ZONES,
  zone_stability: { exit_margin_bpm: 1 },
  study_mode: { loop_durations: [7, 21], jog_steps: [3], footer_height_ratio: 0.3 },
  rest_timer: { tick_sound: 'demo/tick.wav', go_sound: 'demo/go.wav' },
  reflex_ball: { equipment_id: 'demo_ball' },
  audio: { mix: { assets: { coin: { channel: 'effects', trim: -12 } } } },
  unlock: { sound: 'demo/chime.mp3' },
  a_block_added_later: { on: true },
};

let declared;
/** Draw the real page on `response`, and keep the configuration it settled on. */
async function load(response) {
  h.response = response;
  const view = render(<MemoryRouter initialEntries={['/fitness']}><FitnessApp /></MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('[data-fitness-ready="true"]')).toBeTruthy(), { timeout: 10_000 });
  declared = getMixStore().getDeclaration();
  view.unmount();
  return h.configuration;
}

let config;
let mix;
beforeAll(async () => { config = await load(BLOCKS); mix = declared; }, 30_000);
beforeEach(() => { h.context = null; h.identity = null; h.cues.length = 0; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const inProvider = children => (
  <MemoryRouter><FitnessProvider fitnessConfiguration={config} fitnessPlayQueue={[]} setFitnessPlayQueue={() => {}}>{children}</FitnessProvider></MemoryRouter>
);

describe('the page\'s configuration', () => {
  it('carries every top-level block, one nobody has named here included', () => {
    for (const key of Object.keys(BLOCKS)) expect(config.fitness[key], key).toEqual(BLOCKS[key]);
    expect(config.fitness).not.toHaveProperty('fitness');
  });

  it('a block already nested wins over the top-level one, even a falsy one', async () => {
    const nested = await load({ ...BLOCKS, fitness: { unlock: { sound: 'nested/chime.mp3' }, a_block_added_later: false } });
    expect(nested.fitness.unlock).toEqual({ sound: 'nested/chime.mp3' });
    expect(nested.fitness.a_block_added_later).toBe(false);
    expect(nested.fitness.rest_timer).toEqual(BLOCKS.rest_timer);
  }, 30_000);

  it('still turns an old home_screen into the home screen', async () => {
    const { screens, ...rest } = BLOCKS;
    const old = await load({ ...rest, home_screen: screens.home });
    expect(old.fitness.screens).toEqual(screens);
    expect(old.fitness).not.toHaveProperty('home_screen');
  }, 30_000);
});

describe('each block changes what its consumer does', () => {
  it('audio.mix: the page declares the configured trim, and keeps the other sounds', () => {
    expect(mix.assets.coin.trimDb).toBe(-12);
    expect(mix.assets.unlock.trimDb).toBe(-16.5);
  });

  it('zone_stability: a zone is left at the configured margin', async () => {
    let session;
    const Probe = () => { session = useFitnessContext().fitnessSessionInstance; return null; };
    render(inProvider(<Probe />));
    vi.useFakeTimers({ toFake: ['Date'] });
    const store = session.zoneProfileStore;
    const read = (heartRate, after) => {
      vi.setSystemTime(Date.now() + after);
      store.syncFromUsers([{ id: 'rider-a', name: 'Rider A', zoneConfig: ZONES, currentData: { heartRate } }]);
      return store.getProfile('rider-a')?.currentZoneId;
    };
    read(90, 0); read(130, 6000);
    expect(read(130, 1000)).toBe('active');
    expect(read(118, 7000)).toBe('cool'); // 2 under the floor: past a margin of 1, inside the default 5
  });

  it('rest_timer: a rest counts down and ends with the configured sounds', async () => {
    vi.useFakeTimers();
    render(inProvider(<WorkoutRunner steps={[{ kind: 'rest', seconds: 2 }, { kind: 'work', slug: 'demo-lift', reps: 5 }]} />));
    for (let i = 0; i < 12; i += 1) await act(async () => { vi.advanceTimersByTime(250); });
    expect(h.cues.map(([asset]) => asset)).toEqual(['rest_timer', 'rest_timer']);
    expect(h.cues[0][1]).toMatch(/\/media\/demo\/tick\.wav$/);
    expect(h.cues[1][1]).toMatch(/\/media\/demo\/go\.wav$/);
  });

  it('unlock: a granted fingerprint plays the configured chime', async () => {
    const handlers = [];
    vi.spyOn(wsService, 'subscribe').mockImplementation((topics, callback) => {
      if ([].concat(topics).includes('fitness.identity.detected')) handlers.push(callback);
      return () => {};
    });
    let identity;
    const Probe = () => { identity = useIdentity(); return null; };
    render(inProvider(<IdentityProvider><Probe /></IdentityProvider>));
    let verdict;
    act(() => { identity.registerUnlock('demo_lock').then(value => { verdict = value; }); });
    act(() => handlers.forEach(send => send({ topic: 'fitness.identity.detected', matched: true, userId: 'rider-a', authz: { admin: false, locks: ['demo_lock'] } })));
    await waitFor(() => expect(verdict).toEqual({ matched: true, userId: 'rider-a' }));
    expect(h.cues).toEqual([['unlock', expect.stringMatching(/\/media\/demo\/chime\.mp3$/)]]);
  });

  it('reflex_ball: the configured ball is the one a player is put on', async () => {
    const setEquipmentUser = vi.fn();
    h.identity = { activeLock: null, registerAdmin: vi.fn(), clearUnlock: vi.fn(), unlockState: 'idle', unlockedUser: null };
    h.context = {
      fitnessConfiguration: config,
      equipment: [{ id: 'other_ball', type: 'punching_ball' }, { id: 'demo_ball', type: 'punching_ball' }],
      users: [{ id: 'rider-a', name: 'Rider A' }], participantRoster: [{ id: 'rider-a', name: 'Rider A' }],
      fitnessSessionInstance: { sessionId: 'fs-demo', setEquipmentUser, getEquipmentRider: () => null }, setGovernanceSuspended: vi.fn(),
    };
    render(<ReflexBall onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByTestId('reflex-ball-person-rider-a')); });
    expect(setEquipmentUser).toHaveBeenCalledWith('demo_ball', 'rider-a');
  });

  it('study_mode: the player offers the configured loops and jumps, and sizes the footer', async () => {
    h.identity = { registerUnlock: vi.fn(), clearUnlock: vi.fn(), unlockState: 'idle', phase: 'normal' };
    h.context = {
      fitnessConfiguration: config, governanceState: { isGoverned: false, videoLocked: false, requirements: [] },
      participantRoster: [], voiceMemos: [], voiceMemoOverlayState: { open: false }, participantDisplayMap: new Map(), zoneMetadata: {},
      activeHeartRateParticipants: [], zones: [], overlayApp: null, closeApp: vi.fn(), getDisplayName: id => ({ displayName: id }),
      pauseMusicPlayer: vi.fn(), setVideoPlayerPaused: vi.fn(), setGovernanceMedia: vi.fn(), setCurrentMedia: vi.fn(),
      trackRecentlyPlayed: vi.fn(), emitAppEvent: vi.fn(), setCaptureDisabled: vi.fn(), registerVideoPlayer: vi.fn(),
    };
    const viewport = { current: document.createElement('div') };
    viewport.current.getBoundingClientRect = () => ({ width: 1600, height: 1000 });
    render(<MemoryRouter><FitnessPlayer viewportRef={viewport} setPlayQueue={vi.fn()}
      playQueue={[{ id: 'lesson-1', plex: '1', contentId: 'plex:1', title: 'Lesson', duration: 600, labels: [], mediaUrl: '/test/lesson-1.mp4' }]} /></MemoryRouter>);
    await screen.findByLabelText('Back 3 seconds');
    fireEvent.click(screen.getByText('Pause')); // loops are offered while the video is paused
    expect(screen.getByLabelText('Forward 3 seconds')).toBeTruthy();
    expect(screen.queryByLabelText('Forward 10 seconds')).toBeNull();
    expect(screen.getAllByLabelText(/^Loop .* 21 seconds$/).length).toBeGreaterThan(0);
    await waitFor(() => expect(h.footerHeight).toBe(300));
  });
});
