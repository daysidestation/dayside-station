import { entries } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { render, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// --- mocks -----------------------------------------------------------------
// Ambient visualizer pulls its live surface + a stack of session/game hooks and
// heavy screen-framework deps. Stub them so we can assert the theory panel swap
// in isolation (no MIDI, no timers, no overlay context).
const activeNotes = new Map();
let midiSessionInfo = null;
const stubSubscribeRaw = () => () => {};
vi.mock('./useMidiSubscription.js', () => ({
  useMidiSubscription: () => ({ activeNotes, sustainPedal: false, sessionInfo: midiSessionInfo, noteHistory: [], subscribeRaw: stubSubscribeRaw }),
}));

let gamesConfig = {};
let appConfig; // undefined = no household config; null would mean "still loading"
vi.mock('./usePianoConfig.js', () => ({ usePianoConfig: () => ({ gamesConfig, appConfig }) }));

// The launcher state machine has its own suite (useNoteLauncher.test.js). Here
// we drive it as a fixture so each wiring question can be asked on its own.
let launcherState = null;
let launcherArgs = null;
vi.mock('./game-platform/launcher/useNoteLauncher.js', () => ({
  useNoteLauncher: (args) => {
    launcherArgs = args;
    return launcherState;
  },
}));

let launcherUserState = null;
vi.mock('./game-platform/launcher/useLauncherUser.js', () => ({
  useLauncherUser: () => launcherUserState,
}));

// The roster's note-to-player binding has its own suite; here the pick is
// driven directly so the wiring around it can be asked about on its own.
let selectionArgs = null;
vi.mock('./game-platform/input/useNoteSelection.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNoteSelection: (args) => { selectionArgs = args; } };
});

const schoolGate = { status: 'ready', state: 'complete', unlocked: true };
vi.mock('./PianoKiosk/useSchoolGameAccess.js', () => ({
  default: () => schoolGate,
}));

let inactivityArgs = null;
vi.mock('./useInactivityTimer.js', () => ({
  useInactivityTimer: (...args) => {
    inactivityArgs = args;
    return { inactivityState: 'idle', countdownProgress: 0 };
  },
}));
vi.mock('./useSessionTracking.js', () => ({ useSessionTracking: () => ({ sessionDuration: 0 }) }));
vi.mock('./useSpamDetection.js', () => ({
  useSpamDetection: () => ({ spamState: 'normal', warningVisible: false, blackoutRemaining: 0, spamEventCount: 0 }),
}));

// Stable identities: the escape effect depends on these, and fresh vi.fn()s per
// render would re-register on every commit and hide a real dependency bug.
const registerEscapeInterceptor = vi.fn();
const unregisterEscapeInterceptor = vi.fn();
vi.mock('../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx', () => ({
  useScreenOverlay: () => ({ registerEscapeInterceptor, unregisterEscapeInterceptor }),
}));

const stubLogger = vi.hoisted(() => ({
  debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn(),
  child: () => stubLogger,
}));
vi.mock('../../../../frontend/src/lib/logging/Logger.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getLogger: () => stubLogger, default: () => stubLogger };
});

// Real registry shape (ids, labels, statuses, layout) with the lazy chunks
// swapped for a stub: the wiring questions are about which games are offered
// and how they are mounted, not about loading eight real games in jsdom.
let gameProps = null;
let gameShouldThrow = false;
let extraGames = [];
// The lock panels below describe a launcher with NOTHING left to offer; the
// registry's practice entry (Sheet Music) would otherwise stay open under them.
let withoutPractice = false;
const gameBudgetSeen = vi.hoisted(() => ({ value: undefined }));
vi.mock('./gameRegistry.js', async (importOriginal) => {
  const actual = await importOriginal();
  const { useContext } = await import('react');
  const { default: GameBudgetContext } = await import('./PianoKiosk/modes/Games/GameBudgetContext.js');
  const { usePianoPractice } = await import('./PianoActivity.jsx');
  const GameStub = (props) => {
    usePianoPractice(launcherState.activeGameId === 'sheet-music' ? 'score' : null, true);
    gameProps = props;
    gameBudgetSeen.value = useContext(GameBudgetContext);
    if (gameShouldThrow) throw new Error('the board fell over');
    return <div data-testid="game-stub" />;
  };
  const patched = Object.fromEntries(
    Object.entries(actual.GAME_REGISTRY).map(([id, entry]) => [id, { ...entry, LazyComponent: GameStub }]),
  );
  const all = () => ({
    ...Object.fromEntries(Object.entries(patched).filter(([, entry]) => !(withoutPractice && entry.practice))),
    ...Object.fromEntries(extraGames.map((id) => [
      id,
      { label: id, icon: 'game-tetris', status: 'released', layout: 'replace', LazyComponent: GameStub },
    ])),
  });
  return {
    ...actual,
    GAME_REGISTRY: patched,
    getGameEntry: (id) => all()[id] ?? null,
    getGameIds: () => Object.keys(all()),
    getLauncherGames: () => Object.entries(all()).filter(([, entry]) => !entry.officeHidden).map(([id, entry]) => ({ id, ...entry })),
  };
});

// Heavy presentational children are irrelevant here; stub waterfall + keyboard.
// The keyboard mock records the props it received so we can assert it stays
// display-only (no onNoteOn/onNoteOff wiring).
let keyboardProps = null;
vi.mock('./components/NoteWaterfall.jsx', () => ({ NoteWaterfall: () => <div data-testid="waterfall" /> }));
vi.mock('./components/PianoKeyboard.jsx', () => ({
  PianoKeyboard: (props) => {
    keyboardProps = props;
    return <div data-testid="keys" />;
  },
}));

// The day's game time has its own suite (useGameBudgetMeter.test.jsx); here the
// meter is a fixture, and its arguments are what the office is asked about.
const budgetMeter = vi.hoisted(() => ({ args: null, value: { state: 'off', secondsLeft: 0, warn: false } }));
vi.mock('./PianoKiosk/useGameBudgetMeter.js', () => ({
  default: (args) => { budgetMeter.args = args; return budgetMeter.value; },
}));

import { PianoVisualizer } from './PianoVisualizer.jsx';
import { activitySignal } from './PianoKiosk/activitySignal.js';

const freePlay = () => ({
  isOpen: false, activeGameId: null, isHolding: false,
  dismiss: vi.fn(), exitGame: vi.fn(), switchGame: vi.fn(), timeoutMs: 30000, launchNonce: 0,
});

beforeEach(() => {
  launcherState = freePlay();
  launcherUserState = {
    users: [], currentUser: null, pickerOpen: false,
    openPicker: vi.fn(), closePicker: vi.fn(), pickUser: vi.fn(),
  };
  Object.assign(schoolGate, { status: 'ready', state: 'complete', unlocked: true, via: undefined });
  launcherArgs = null;
  inactivityArgs = null;
  gameProps = null;
  gameShouldThrow = false;
  extraGames = [];
  withoutPractice = false;
  gamesConfig = {};
  appConfig = undefined;
  midiSessionInfo = null;
  selectionArgs = null;
  registerEscapeInterceptor.mockClear();
  unregisterEscapeInterceptor.mockClear();
  stubLogger.warn.mockClear();
  stubLogger.info.mockClear();
});

describe('PianoVisualizer MIDI session end', () => {
  afterEach(() => vi.useRealTimers());

  it('dismisses ambient free play after showing its summary', () => {
    vi.useFakeTimers();
    midiSessionInfo = { event: 'session_end', noteCount: 24, duration: 30 };
    const onSessionEnd = vi.fn();
    const { container } = render(<PianoVisualizer onSessionEnd={onSessionEnd} />);

    expect(container.querySelector('.session-summary')).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(onSessionEnd).toHaveBeenCalledWith(midiSessionInfo);
  });

  it('never lets an ambient session timeout unmount a live game', () => {
    vi.useFakeTimers();
    midiSessionInfo = { event: 'session_end', noteCount: 24, duration: 30 };
    launcherState = { ...launcherState, activeGameId: 'chess' };
    const onSessionEnd = vi.fn();
    const { container } = render(<PianoVisualizer onSessionEnd={onSessionEnd} />);

    expect(container.querySelector('[data-testid="game-stub"]')).toBeTruthy();
    expect(container.querySelector('.session-summary')).toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    expect(onSessionEnd).not.toHaveBeenCalled();
  });
});

describe('PianoVisualizer ambient view', () => {
  it('renders the full theory panel (circle · staff · chord) in the header', () => {
    const { container } = render(<PianoVisualizer />);
    const header = container.querySelector('.piano-header');
    expect(header).toBeTruthy();
    // Theory panel present: circle of fifths + staff + chord speller.
    expect(header.querySelector('.theory-panel--row')).toBeTruthy();
    expect(header.querySelector('.piano-circle-of-fifths')).toBeTruthy();
    expect(header.querySelector('.chord-staff')).toBeTruthy();
    expect(header.querySelector('.piano-chord-name')).toBeTruthy();
  });

  it('keeps the keyboard display-only (no touch input wiring)', () => {
    const { getByTestId } = render(<PianoVisualizer />);
    expect(getByTestId('keys')).toBeTruthy();
    expect(keyboardProps).toBeTruthy();
    expect(keyboardProps.onNoteOn).toBeUndefined();
    expect(keyboardProps.onNoteOff).toBeUndefined();
    expect(keyboardProps.showLabels).toBe(true);
  });
});

describe('PianoVisualizer game launcher', () => {
  it('shows no launcher while the player is just playing', () => {
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.note-launcher')).toBeNull();
    expect(container.querySelector('.waterfall-container')).toBeTruthy();
  });

  it('renders the launcher over the free-play view when it opens', () => {
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.note-launcher')).toBeTruthy();
    // Free play stays underneath: dismissing must not have cost you anything.
    expect(container.querySelector('.waterfall-container')).toBeTruthy();
  });

  it('shows the school lock instead of game keys while work is incomplete', () => {
    withoutPractice = true;
    launcherUserState = {
      ...launcherUserState,
      users: [{ id: 'kid1', name: 'Kid One' }], currentUser: 'kid1', identityStale: false,
    };
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);

    // Named since 2026-09-02: an unattributed "finish today's schoolwork" is
    // indistinguishable from a broken piano to everyone it is not about.
    expect(container.textContent).toContain('Kid One still has schoolwork to finish today.');
    expect(container.querySelectorAll('.nl-key')).toHaveLength(0);
    expect(launcherArgs.slots).toEqual([]);
  });

  // Owner ruling 2026-11-23: practising is what games are switched off in
  // favour of, so Sheet Music stays open under a school lock. The game keys
  // stay drawn in place, locked, and take no note.
  it('keeps Sheet Music open under a school lock, the games locked in place', () => {
    launcherUserState = {
      ...launcherUserState,
      users: [{ id: 'kid1', name: 'Kid One' }], currentUser: 'kid1', identityStale: false,
    };
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);

    expect(container.querySelector('.note-launcher--school-locked')).toBeNull();
    expect(container.querySelector('.note-launcher__notice').textContent).toContain('Kid One');
    expect(container.querySelectorAll('.nl-key')).toHaveLength(10);
    expect([...container.querySelectorAll('.nl-key:not(.is-locked)')].map((key) => key.textContent)).toEqual([expect.stringContaining('Sheet Music')]);
    expect(launcherArgs.slots.map((slot) => [slot.gameId, slot.noteName])).toEqual([['sheet-music', 'D5']]);
    expect(launcherArgs.selectionPaused).toBe(false);
  });

  it('runs Sheet Music for a player games are off for, and hands it the player and the board', () => {
    appConfig = { gameAccess: { disabledFor: ['kid1'] } };
    launcherUserState = { ...launcherUserState, users: [{ id: 'kid1', name: 'Kid One' }], currentUser: 'kid1', identityStale: true };
    launcherState = { ...launcherState, activeGameId: 'sheet-music' };
    const { queryByTestId } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeTruthy();
    expect(launcherState.exitGame).not.toHaveBeenCalled();
    expect(gameProps).toMatchObject({ currentUser: 'kid1', identityStale: true, users: [{ id: 'kid1', name: 'Kid One' }] });
    const activities = [...entries.values()].map(entry => entry.value);
    const drill = activities.find(a => a.schema === 'piano.practice');
    expect(activities.find(a => a.id === drill.parentId)).toMatchObject({
      schema: 'app.running', payload: { appId: 'piano', mode: 'office-learn' },
    });
    expect(drill.contexts).toContainEqual({ schema: 'controlTarget', version: 1, payload: { activityId: drill.id, actions: [] } });
    expect(typeof gameProps.onPickUser).toBe('function');
    expect(typeof gameProps.subscribeRaw).toBe('function');
  });

  it('exits and never mounts a note-launched game when school is locked', () => {
    launcherUserState = { ...launcherUserState, currentUser: 'kid1' };
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { queryByTestId, container } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeNull();
    expect(container.querySelector('.waterfall-container')).toBeTruthy();
    expect(launcherState.exitGame).toHaveBeenCalledWith('school-locked');
  });

  // An accepted invitation opens chess-live with the page, before the roster and the school have answered: the game
  // waits unrendered for the verdict, and is ended only if the verdict is no.
  it('holds a game opened with the page until the verdict, and ends it if that is no', () => {
    launcherUserState = { ...launcherUserState, currentUser: 'kid1' };
    Object.assign(schoolGate, { status: 'loading', state: null, unlocked: false });
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { queryByTestId, rerender } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeNull();
    expect(launcherState.exitGame).not.toHaveBeenCalled();
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });
    rerender(<PianoVisualizer />);
    expect(queryByTestId('game-stub')).toBeNull();
    expect(launcherState.exitGame).toHaveBeenCalledWith('school-locked');
  });

  // The early pass (school economy slice 1) opens ONE game on the tablet. The
  // office screen has no relock and no consume, so a pass read here would be
  // an unmetered back door: a pass-only unlock is still a school lock.
  it('ignores an early pass: no game keys, and a running game is exited', () => {
    withoutPractice = true;
    launcherUserState = {
      ...launcherUserState,
      users: [{ id: 'kid1', name: 'Kid One' }], currentUser: 'kid1', identityStale: false,
    };
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: true, via: 'pass' });
    launcherState = { ...launcherState, isOpen: true, activeGameId: 'tetris' };
    const { queryByTestId, container } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeNull();
    expect(container.querySelectorAll('.nl-key')).toHaveLength(0);
    expect(launcherArgs.slots).toEqual([]);
    expect(launcherState.exitGame).toHaveBeenCalledWith('school-locked');
  });

  // 2026-09-27: a player games are disabled for re-picked himself and played
  // chess. The school verdict was `complete`; `disabledFor` reached only the
  // panel copy, so the launcher still took game keys and nothing ended a game.
  it('pauses game selection for a player games are disabled for, even with school complete', () => {
    withoutPractice = true;
    appConfig = { gameAccess: { disabledFor: ['kid1'] } };
    launcherUserState = {
      ...launcherUserState,
      users: [{ id: 'kid1', name: 'Kid One' }], currentUser: 'kid1', identityStale: false,
    };
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);

    expect(container.textContent).toContain('Games are off');
    expect(container.querySelectorAll('.nl-key')).toHaveLength(0);
    expect(launcherArgs.slots).toEqual([]);
  });

  it('exits and never mounts a game for a player games are disabled for', () => {
    appConfig = { gameAccess: { disabledFor: ['kid1'] } };
    launcherUserState = { ...launcherUserState, currentUser: 'kid1' };
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { queryByTestId } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeNull();
    expect(launcherState.exitGame).toHaveBeenCalledWith('games-off');
  });

  // The admin kept some games for this player: a game outside that list ends with the games-off reason, not school-locked.
  it('exits a game outside the games kept for a player, with the games-off reason', () => {
    appConfig = { gameAccess: { disabledFor: ['kid1'], allow: { kid1: ['tetris'] } } };
    launcherUserState = { ...launcherUserState, currentUser: 'kid1' };
    launcherState = { ...launcherState, activeGameId: 'chess-live' };
    const { queryByTestId } = render(<PianoVisualizer />);

    expect(queryByTestId('game-stub')).toBeNull();
    expect(launcherState.exitGame).toHaveBeenCalledWith('games-off');
    expect(launcherState.exitGame).not.toHaveBeenCalledWith('school-locked');
  });

  it('builds one key per released registry game, and omits unreleased ones', () => {
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);
    const keys = container.querySelectorAll('.nl-key');
    // Eight of the nine first games are released (card-game is preview), then
    // Sheet Music on D5 and 2048 on E5.
    expect(keys).toHaveLength(10);
    expect(keys[8].textContent).toContain('Sheet Music');
    expect(keys[9].textContent).toContain('2048');
    expect(container.textContent).not.toContain('Battle Stadium');
  });

  it('offers the board games config never listed, so they are reachable here', () => {
    launcherState = { ...launcherState, isOpen: true };
    const { container } = render(<PianoVisualizer />);
    // Config only ever carried the five games that had activation combos.
    expect(container.textContent).toContain('Piano Chess');
    expect(container.textContent).toContain('Connect Four');
    expect(container.textContent).toContain('Piano Checkers');
  });

  it('hides the waterfall and keyboard once a game is running', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.waterfall-container')).toBeNull();
    expect(container.querySelector('.keyboard-container')).toBeNull();
  });

  // A 'replace' game is meant to take the whole viewport. The waterfall and
  // keyboard were dropped for it but the theory band never was, so the staff,
  // circle of fifths and chord name stayed lit under the game — reported from
  // the office screen 2026-08-18 as the game "painting on top of whatever was
  // already there". They also keep re-rendering at MIDI rates while hidden.
  it('drops the theory band too — a replace game means the whole viewport', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.theory-panel--row')).toBeNull();
    expect(container.querySelector('.piano-circle-of-fifths')).toBeNull();
    expect(container.querySelector('.chord-staff')).toBeNull();
    expect(container.querySelector('.piano-chord-name')).toBeNull();
  });

  it('still shows the theory band in the ambient view', () => {
    launcherState = { ...launcherState, activeGameId: null };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.theory-panel--row')).toBeTruthy();
  });

  it('opens over a running game without ending it', () => {
    launcherState = { ...launcherState, isOpen: true, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    // An accidental combo mid-Tetris must not cost you the game: the launcher
    // draws on top (z-index 60 over the game's 50) and the game keeps running.
    expect(container.querySelector('.note-launcher')).toBeTruthy();
    expect(container.querySelector('.tetris-fullscreen')).toBeTruthy();
    expect(launcherState.exitGame).not.toHaveBeenCalled();
  });

  it('keeps the slot list stable across re-renders', () => {
    launcherState = { ...launcherState, isOpen: true };
    const { rerender } = render(<PianoVisualizer />);
    const first = launcherArgs.slots;
    rerender(<PianoVisualizer />);
    // Rebuilding inline would hand the selection effect a new array at MIDI
    // rates, re-running it on every note.
    expect(launcherArgs.slots).toBe(first);
  });

  it('warns when there are more released games than launcher keys', () => {
    extraGames = ['tenth-game', 'eleventh-game'];
    render(<PianoVisualizer />);
    // Sheet Music took the ninth key, so both extras are dropped.
    expect(stubLogger.warn).toHaveBeenCalledWith('launcher.slots-overflow', { dropped: ['tenth-game', 'eleventh-game'] });
  });

  it('does not warn when every released game has a key', () => {
    render(<PianoVisualizer />);
    expect(stubLogger.warn).not.toHaveBeenCalled();
  });
});

describe('PianoVisualizer launcher chrome', () => {
  it('mounts the hold ring as a sibling of the launcher, not inside it', () => {
    launcherState = { ...launcherState, isOpen: true, isHolding: true };
    const { container } = render(<PianoVisualizer />);
    const root = container.querySelector('.piano-visualizer');
    const launcher = root.querySelector('.note-launcher');
    const ring = root.querySelector('.nl-hold');
    expect(launcher).toBeTruthy();
    expect(ring).toBeTruthy();
    // The ring must outlive the overlay closing — holding the combo with the
    // launcher open toggles it shut and only then quits at 2s.
    expect(launcher.contains(ring)).toBe(false);
    expect(ring.parentElement).toBe(root);
    expect(launcher.parentElement).toBe(root);
  });

  it('shows the hold ring with the launcher closed', () => {
    launcherState = { ...launcherState, isOpen: false, isHolding: true };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.nl-hold')).toBeTruthy();
    expect(container.querySelector('.note-launcher')).toBeNull();
  });

  it('shows no ring when nothing is being held', () => {
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.nl-hold')).toBeNull();
  });
});

describe('PianoVisualizer escape handling', () => {
  it('leaves escape alone during free play', () => {
    render(<PianoVisualizer />);
    expect(registerEscapeInterceptor).not.toHaveBeenCalled();
  });

  it('closes the launcher on escape and consumes the key', () => {
    launcherState = { ...launcherState, isOpen: true };
    render(<PianoVisualizer />);
    expect(registerEscapeInterceptor).toHaveBeenCalledTimes(1);
    const intercept = registerEscapeInterceptor.mock.calls[0][0];
    expect(intercept()).toBe(true);
    expect(launcherState.dismiss).toHaveBeenCalledWith('escape');
    // Dismiss only — escape must not cost you the game you were playing.
    expect(launcherState.exitGame).not.toHaveBeenCalled();
  });

  it('still swallows escape while a game is running', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    render(<PianoVisualizer />);
    const intercept = registerEscapeInterceptor.mock.calls[0][0];
    expect(intercept()).toBe(true);
    expect(launcherState.dismiss).not.toHaveBeenCalled();
    expect(launcherState.exitGame).not.toHaveBeenCalled();
  });
});

describe('PianoVisualizer inactivity suppression', () => {
  it('counts an open launcher as activity', () => {
    launcherState = { ...launcherState, isOpen: true };
    render(<PianoVisualizer />);
    expect(inactivityArgs[2]).toBe(true);
  });

  it('counts a running game as activity', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    render(<PianoVisualizer />);
    expect(inactivityArgs[2]).toBe(true);
  });

  it('lets the timer run during free play', () => {
    render(<PianoVisualizer />);
    expect(inactivityArgs[2]).toBe(false);
  });
});

describe('PianoVisualizer game mount', () => {
  it('hands a game its config section when one exists', () => {
    gamesConfig = { tetris: { speed: 3 } };
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    render(<PianoVisualizer />);
    expect(gameProps.gameConfig).toEqual({ speed: 3 });
  });

  it('hands a game null rather than undefined when config never listed it', () => {
    launcherState = { ...launcherState, activeGameId: 'chess' };
    render(<PianoVisualizer />);
    // Chess, connect-four and checkers were never in the games config.
    expect(gameProps.gameConfig).toBeNull();
  });

  it('quits the game on its own exit, rather than merely closing the launcher', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    render(<PianoVisualizer />);
    gameProps.onDeactivate();
    expect(launcherState.exitGame).toHaveBeenCalledWith('game-exit');
    expect(launcherState.dismiss).not.toHaveBeenCalled();
  });
});

describe('PianoVisualizer game crash containment', () => {
  let errorSpy;
  beforeEach(() => {
    // React logs the caught error to console.error by design.
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it('catches a throwing game instead of blanking the office screen', () => {
    gameShouldThrow = true;
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.textContent).toContain('Tetris stopped.');
    // The rest of the visualizer is still standing.
    expect(container.querySelector('.piano-header')).toBeTruthy();
  });

  it('quits the game from the crash screen, not just the launcher', () => {
    gameShouldThrow = true;
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    fireEvent.click(container.querySelector('.pg-btn'));
    // A crash exit is logged apart from a clean one — the two say very
    // different things about a game when they show up in the session log.
    expect(launcherState.exitGame).toHaveBeenCalledWith('crash');
    expect(launcherState.dismiss).not.toHaveBeenCalled();
  });
});

// The office screen has no breadcrumb rail and no user chip, so a game opened
// into a board that named neither itself nor whose it was.
describe('office game chrome', () => {
  it('passes the roster-resolved player name into the game, never just the id', () => {
    launcherUserState = {
      ...launcherUserState,
      users: [{ id: 'learner4-kern', group_label: 'Learner4', name: 'Learner4 Kern' }],
      currentUser: 'learner4-kern',
    };
    launcherState = { ...launcherState, activeGameId: 'chess' };
    render(<PianoVisualizer />);

    expect(gameProps.currentUser).toBe('learner4-kern');
    expect(gameProps.playerName).toBe('Learner4');
  });

  it('names the game and the player while one is running', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    const chrome = container.querySelector('.office-game-chrome');
    expect(chrome).toBeTruthy();
    expect(chrome.textContent).toContain('Tetris');
  });

  it('says so when nobody is selected rather than leaving it blank', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    // A game filed under nobody is worth seeing, not hiding.
    expect(container.querySelector('.office-game-chrome__name--none')).toBeTruthy();
  });

  it('shows no chrome in the ambient view — there is no game to name', () => {
    launcherState = { ...launcherState, activeGameId: null };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('.office-game-chrome')).toBeNull();
  });

  // A `replace` game roots itself `position: absolute; inset: 0` (see
  // PianoChessGame.scss), so its containing block decides how much room it
  // thinks it has. With the game as a direct child of `.tetris-fullscreen`, that
  // block was the WHOLE 720px wrapper — the chrome's 52px strip included — and
  // the header printed straight over the eighth rank of the chessboard.
  //
  // The stage is the fix and it is structural, not cosmetic: it is the only
  // positioned box between the two, so `inset: 0` resolves to the space the
  // chrome has already given back. Nothing here can be asserted from geometry
  // (jsdom has no layout), so the nesting itself is the contract.
  it('puts the game in a stage BELOW the chrome, never in the chrome’s own box', () => {
    launcherState = { ...launcherState, activeGameId: 'tetris' };
    const { container } = render(<PianoVisualizer />);
    const wrapper = container.querySelector('.tetris-fullscreen');
    const chrome = wrapper.querySelector('.office-game-chrome');
    const stage = wrapper.querySelector('.tetris-fullscreen__stage');

    expect(stage).toBeTruthy();
    // Siblings in a flex column: the chrome takes its strip, the stage takes
    // the rest. If the chrome were inside the stage they would share a box
    // again and the overlap would be back.
    expect(stage.parentElement).toBe(wrapper);
    expect(stage.contains(chrome)).toBe(false);
    // Order matters — the chrome is the strip at the top.
    expect(chrome.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // And the game must actually be inside the stage, not beside it.
    expect(stage.childElementCount).toBeGreaterThan(0);
  });
});

describe('PianoVisualizer school lock and a stale identity', () => {
  const rosterOf = (currentUser, identityStale) => ({
    users: [{ id: 'learner-one', name: 'Learner One' }, { id: 'test-user', name: 'Test User' }],
    currentUser, identityStale,
    pickerOpen: false, openPicker: vi.fn(), closePicker: vi.fn(), pickUser: vi.fn(),
  });

  // THE 2026-09-02 REPORT. The office screen remembered a profile picked five
  // days earlier, read the school gate against it, and told the person standing
  // there to finish schoolwork that was not theirs. A denial is the one verdict
  // that must not rest on an identity nobody confirmed today.
  it('asks who is playing instead of locking against a stale identity', () => {
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', true);
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });

    const { container } = render(<PianoVisualizer />);

    expect(container.querySelector('.note-launcher--school-locked')).toBeNull();
    expect(container.querySelector('.note-launcher--users')).toBeTruthy();
  });

  // The other half of the same rule: once the person has named themselves
  // today, the denial is theirs and it stands. Re-asking here would turn the
  // lock into a menu of profiles to try until one opens.
  it('keeps the lock when the denied identity was chosen today', () => {
    withoutPractice = true;
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', false);
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });

    const { container } = render(<PianoVisualizer />);

    expect(container.querySelector('.note-launcher--school-locked')).toBeTruthy();
    expect(container.querySelector('.note-launcher--users')).toBeNull();
  });

  // Staleness only matters where being wrong costs someone access. An unlocked
  // verdict against a stale profile costs a misfiled chess record, and stopping
  // to ask would put a prompt in front of every child every morning.
  it('does not interrupt an unlocked player just because the pick is old', () => {
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', true);
    Object.assign(schoolGate, { status: 'ready', state: 'complete', unlocked: true });

    const { container } = render(<PianoVisualizer />);

    expect(container.querySelector('.note-launcher--games')).toBeTruthy();
    expect(container.querySelector('.note-launcher--users')).toBeNull();
  });

  // The lock never said whose day it was reading, which is why five days of it
  // read as "the piano is broken" rather than "this is Learner One's lock".
  it('names the learner the lock belongs to', () => {
    withoutPractice = true;
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', false);
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });

    const { container } = render(<PianoVisualizer />);

    expect(container.querySelector('.note-launcher--school-locked').textContent)
      .toContain('Learner One');
  });
});


describe('PianoVisualizer profile switches', () => {
  const rosterOf = (currentUser, identityStale) => ({
    users: [{ id: 'learner-one', name: 'Learner One' }, { id: 'learner-two', name: 'Learner Two' }],
    currentUser, identityStale,
    pickerOpen: false, openPicker: vi.fn(), closePicker: vi.fn(), pickUser: vi.fn(),
  });

  // Switching profiles after a denial stays one key press away — the games keep
  // per-player history and levels, so there is a real pull toward your own lane
  // and no reason to add a wall. But a switch that lands immediately after a
  // "no" is the one worth being able to find later, and the ordinary
  // `launcher.user-selected` line cannot be told apart from a normal pick.
  it('records a profile switch made under a school denial', () => {
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', false);
    Object.assign(schoolGate, { status: 'ready', state: 'incomplete', unlocked: false });
    render(<PianoVisualizer />);
    launcherUserState.openPicker();

    act(() => selectionArgs.onSelect({ id: 'learner-two', name: 'Learner Two' }, { userId: 'learner-two' }));

    expect(launcherUserState.pickUser).toHaveBeenCalledWith('learner-two');
    expect(stubLogger.info).toHaveBeenCalledWith(
      'launcher.user-switched-after-deny',
      expect.objectContaining({ from: 'learner-one', to: 'learner-two', deniedState: 'incomplete' }),
    );
  });

  it('does not record an ordinary switch made with games open', () => {
    launcherState = { ...launcherState, isOpen: true };
    launcherUserState = rosterOf('learner-one', false);
    Object.assign(schoolGate, { status: 'ready', state: 'complete', unlocked: true });
    render(<PianoVisualizer />);

    act(() => selectionArgs.onSelect({ id: 'learner-two', name: 'Learner Two' }, { userId: 'learner-two' }));

    expect(launcherUserState.pickUser).toHaveBeenCalledWith('learner-two');
    expect(stubLogger.info).not.toHaveBeenCalledWith(
      'launcher.user-switched-after-deny', expect.anything(),
    );
  });
});

describe('PianoVisualizer: the day\'s game time, the same allowance as the tablet', () => {
  beforeEach(() => {
    budgetMeter.args = null;
    budgetMeter.value = { state: 'off', secondsLeft: 0, warn: false };
    gameBudgetSeen.value = undefined;
    launcherUserState = { ...launcherUserState, currentUser: 'learner_1', users: [{ id: 'learner_1', name: 'One' }] };
  });

  it('meters a game for the player at the keys, and only while one runs', () => {
    render(<PianoVisualizer />);
    expect(budgetMeter.args).toMatchObject({ learnerId: 'learner_1', active: false });
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    render(<PianoVisualizer />);
    expect(budgetMeter.args).toMatchObject({ learnerId: 'learner_1', active: true });
  });

  it('a guest is metered as the household\'s guest, as on the tablet', () => {
    launcherUserState = { ...launcherUserState, currentUser: null, users: [] };
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    render(<PianoVisualizer />);
    expect(budgetMeter.args).toMatchObject({ learnerId: 'guest', active: true });
  });

  it('practice (Sheet Music) is not game time', () => {
    launcherState = { ...launcherState, activeGameId: 'sheet-music' };
    render(<PianoVisualizer />);
    expect(budgetMeter.args).toMatchObject({ active: false });
  });

  it('a game with a friend is not game time, and opens with no time left', () => {
    launcherState = { ...launcherState, activeGameId: 'chess-live' };
    const { getByTestId } = render(<PianoVisualizer />);
    expect(budgetMeter.args).toMatchObject({ active: false });
    expect(getByTestId('game-stub')).toBeTruthy();
  });

  it('a friend game handed over to the computer becomes ordinary chess: metered, with no second exercise', () => {
    appConfig = { gameGate: { enabled: true, games: ['chess'] } };
    launcherState = { ...launcherState, activeGameId: 'chess', launchNonce: 4 };
    const gated = render(<PianoVisualizer />);
    expect(gated.queryByTestId('game-stub')).toBeNull();
    gated.unmount();

    appConfig = { gameGate: { enabled: true, games: ['other'] } };
    launcherState = { ...launcherState, activeGameId: 'chess-live', launchNonce: 4 };
    const view = render(<PianoVisualizer />);
    act(() => gameProps.onSocialChange(false));
    expect(launcherState.switchGame).toHaveBeenCalledWith('chess');
    appConfig = { gameGate: { enabled: true, games: ['chess'] } };
    launcherState = { ...launcherState, activeGameId: 'chess', launchNonce: 5 };
    view.rerender(<PianoVisualizer />);
    expect(view.getByTestId('game-stub')).toBeTruthy();
    expect(budgetMeter.args).toMatchObject({ active: true });
  });

  it('hands a friend game no way to the computer when the player has no ordinary chess', () => {
    launcherState = { ...launcherState, activeGameId: 'chess-live' };
    appConfig = { gameAccess: { disabledFor: ['learner_1'], allow: { learner_1: ['chess-live'] } } };
    const view = render(<PianoVisualizer />);
    expect(view.getByTestId('game-stub')).toBeTruthy();
    expect(gameProps.onSocialChange).toBeNull();
    appConfig = { gameAccess: { disabledFor: ['learner_1'], allow: { learner_1: ['chess-live', 'chess'] } } };
    view.rerender(<PianoVisualizer />);
    expect(gameProps.onSocialChange).toBeTypeOf('function');
  });

  it('hands the game the day\'s clocks', () => {
    budgetMeter.value = { state: 'playing', limited: true, secondsLeft: 600, todaySeconds: 1200, warn: false, idleAfterSeconds: 90 };
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    render(<PianoVisualizer />);
    expect(gameBudgetSeen.value).toEqual({ limited: true, secondsLeft: 600, todaySeconds: 1200, warn: false, idleAfterSeconds: 90 });
  });

  it('says when a game is on the screen and when it leaves, and never for practice', () => {
    const said = name => stubLogger.info.mock.calls.filter(([event]) => event === name).map(([, detail]) => detail);
    stubLogger.info.mockClear();
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    const view = render(<PianoVisualizer />);
    expect(said('game.mount')).toEqual([expect.objectContaining({ game: 'tiles-2048' })]);
    expect(said('game.unmount')).toEqual([]);
    view.unmount();
    expect(said('game.unmount')).toEqual([expect.objectContaining({ game: 'tiles-2048', playedMs: expect.any(Number) })]);
    stubLogger.info.mockClear();
    launcherState = { ...launcherState, activeGameId: 'sheet-music' };
    render(<PianoVisualizer />);
    expect(said('game.mount')).toEqual([]);
  });

  it('time up: the time-up screen in the game\'s place, saying how to leave from the keys', () => {
    budgetMeter.value = { state: 'depleted', limited: true, secondsLeft: 0, todaySeconds: 2700, warn: false };
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    const { container } = render(<PianoVisualizer />);
    expect(container.querySelector('[data-testid="game-stub"]')).toBeNull();
    expect(container.textContent).toMatch(/Games are done for today/);
    expect(container.querySelector('.piano-games__budget-keys').textContent).toMatch(/lowest and highest keys/);
    expect(container.querySelector('.piano-games__budget-back')).toBeNull();
  });

  it('a key played here counts as someone present, as the tablet\'s keys do', () => {
    const before = activitySignal.lastActivityAt();
    launcherState = { ...launcherState, activeGameId: 'tiles-2048' };
    const view = render(<PianoVisualizer />);
    activeNotes.set(60, { velocity: 80 });
    const later = before + 5000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    view.rerender(<PianoVisualizer key="same" />);
    view.rerender(<PianoVisualizer />);
    activeNotes.delete(60);
    now.mockRestore();
    expect(activitySignal.lastActivityAt()).toBe(later);
  });

  it('while the launcher is open over a game, the game is handed no keys and told its input is paused', () => {
    activeNotes.set(21, { velocity: 80 });
    launcherState = { ...launcherState, activeGameId: 'tiles-2048', isOpen: true };
    render(<PianoVisualizer />);
    activeNotes.delete(21);
    expect(gameProps.inputPaused).toBe(true);
    expect(gameProps.activeNotes.size).toBe(0);
  });
});

it('offers keyboard retry and explicit exit on an empty paired roster', async () => {
  const { PairedPracticeContext } = await import('./PianoKiosk/modes/SheetMusic/pairedPracticeClient.js');
  const practice = { current: () => true, exit: vi.fn(async () => {}) };
  appConfig = {};
  launcherState.activeGameId = 'sheet-music';
  launcherUserState.rosterStatus = 'empty';
  launcherUserState.retryRoster = vi.fn();
  const view = render(<PairedPracticeContext.Provider value={practice}>
    <PianoVisualizer />
  </PairedPracticeContext.Provider>);
  expect(view.getByRole('status').textContent).toMatch(/No piano profiles.*C4.*D4/);
  const play = note => selectionArgs.onSelect(selectionArgs.slots.find(slot => slot.note === note).item);
  act(() => play(60));
  expect(launcherUserState.retryRoster).toHaveBeenCalledTimes(1);
  await act(async () => play(62));
  expect(practice.exit).toHaveBeenCalledTimes(1);
  expect(launcherState.exitGame).toHaveBeenCalled();
});

it('holds the paired practice stage through roster retry and settles when both sources arrive', async () => {
  const { PairedPracticeContext } = await import('./PianoKiosk/modes/SheetMusic/pairedPracticeClient.js');
  const practice = { current: () => true };
  appConfig = {};
  launcherState.activeGameId = 'sheet-music';
  Object.assign(launcherUserState, { users: [], rosterStatus: 'loading', retryRoster: vi.fn() });
  const piano = () => <PairedPracticeContext.Provider value={practice}><PianoVisualizer /></PairedPracticeContext.Provider>;
  const view = render(piano());
  expect(view.container.querySelector('.tetris-fullscreen__stage .ds-slot--loading .ds-skeleton')).toBeTruthy();
  launcherUserState.rosterStatus = 'failed';
  view.rerender(piano());
  fireEvent.click(view.getByRole('button', { name: 'Retry' }));
  expect(launcherUserState.retryRoster).toHaveBeenCalledTimes(1);
  launcherUserState.rosterStatus = 'loading';
  view.rerender(piano());
  Object.assign(launcherUserState, { users: [{ id: 'sample' }], rosterStatus: 'ready' });
  view.rerender(piano());
  expect(view.getByTestId('game-stub')).toBeTruthy();
  expect(stubLogger.info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
    componentId: 'PianoVisualizer', regionId: 'practice', outcome: 'loaded', missing: false,
  }));
});
