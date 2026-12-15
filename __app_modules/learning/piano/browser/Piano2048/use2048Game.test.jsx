// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';
import { addressingPolicyFor } from '../game-platform/addressing/addressingPolicy.js';
import { STAFF_SETTLE_MS } from '../game-platform/families/bound-action/usePromptBindings.js';

const { logs, saveGame, boards, server } = vi.hoisted(() => ({
  logs: [], saveGame: vi.fn(), boards: { next: null },
  server: {
    fetchResumable: null, saveProgress: null, beaconProgress: null, archiveGame: null,
  },
}));

vi.mock('../../../../../frontend/src/lib/logging/singleton.js', () => {
  const stub = {
    debug: () => {}, sampled: () => {}, log: () => {}, error: () => {},
    info: (event, data) => logs.push(['info', event, data]),
    warn: (event, data) => logs.push(['warn', event, data]),
    child: () => stub,
  };
  return { getChildLogger: () => stub, getDaysideLogger: () => stub, default: () => stub };
});

vi.mock('../game-platform/api/createPianoGameClient.js', () => ({
  createPianoGameClient: () => ({
    saveGame,
    fetchResumable: (...args) => server.fetchResumable(...args),
    saveProgress: (...args) => server.saveProgress(...args),
    beaconProgress: (...args) => server.beaconProgress(...args),
    archiveGame: (...args) => server.archiveGame(...args),
  }),
}));

// The opening board is the test's to choose; every rule after it is the real one.
vi.mock('./engine2048.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, createBoard: (rng) => (boards.next ? [...boards.next] : actual.createBoard(rng)) };
});

const { use2048Game } = await import('./use2048Game.js');
const { checkpointKey, recordOf } = await import('./resume2048.js');
const { activitySignal } = await import('../PianoKiosk/activitySignal.js');
const { PROGRESS_DEBOUNCE_MS, SERVER_ASK_TIMEOUT_MS } = await import('../game-platform/runtime/resumeChoice.js');

const NO_NOTES = new Map();
const notes = (pitches) => new Map(pitches.map((note) => [note, { velocity: 80 }]));
const CONFIG = { enabled: true, users: { learner_1: {} } };
/** The player's reading-ladder start (a step id), or the household's (step 1). */
const policy = (start = null, learnerId = 'learner_1', ladder = {}) => addressingPolicyFor({
  config: {
    ...CONFIG,
    readingLadder: ladder,
    users: { ...CONFIG.users, ...(learnerId ? { [learnerId]: start === null ? {} : { readingLadder: { start } } } : {}) },
  },
  learnerId,
  completedGames: 0,
});
const ONE_TWO = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const ONE_FROM_2048 = [1024, 1024, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
// Only up or right moves; up leaves no move at all, whatever tile appears.
const ONE_FROM_LOSS = [2, 4, 8, 0, 4, 8, 16, 32, 8, 16, 32, 64, 16, 32, 64, 128];

function setup({ board = ONE_TWO, policy: initial = policy(), gate = null } = {}) {
  boards.next = board;
  let props = { activeNotes: NO_NOTES, addressingPolicy: initial };
  const wrapper = ({ children }) => (
    <MatchGateContext.Provider value={gate}>{children}</MatchGateContext.Provider>
  );
  const view = renderHook((p) => use2048Game({ ...p, rng: () => 0.1 }), { initialProps: props, wrapper });
  const update = (next) => { props = { ...props, ...next }; view.rerender(props); };
  const game = () => view.result.current;
  return {
    game,
    update,
    unmount: () => view.unmount(),
    start: () => act(() => { game().startGame(); }),
    // Play a slot's written notes, let them settle, and let go.
    play: (slot) => {
      update({ activeNotes: notes(game().prompts[slot].pitches) });
      act(() => { vi.advanceTimersByTime(STAFF_SETTLE_MS); });
      update({ activeNotes: NO_NOTES });
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  logs.length = 0;
  saveGame.mockReset();
  saveGame.mockResolvedValue({ ok: true });
  localStorage.clear();
  // The server, as a store that really keeps what it is sent.
  server.slots = new Map();
  server.fetchResumable = vi.fn(async (userId) => {
    const open = [...server.slots.values()].filter((r) => r.user_id === userId && r.ended_by === 'in_progress');
    const record = open.at(-1) ?? null;
    return { window_days: 3, game: record ? { game_id: record.game_id, pinned: false, age_ms: 0, record } : null };
  });
  server.saveProgress = vi.fn(async (record) => {
    const had = server.slots.get(record.game_id);
    if (had && had.ended_by !== 'in_progress') return { saved: false };
    server.slots.set(record.game_id, record);
    return { saved: true };
  });
  server.beaconProgress = vi.fn((record) => { server.saveProgress(record); return true; });
  server.archiveGame = vi.fn(async (record) => { server.slots.set(record.game_id, record); return { archived: true }; });
});
afterEach(() => vi.useRealTimers());

describe('use2048Game', () => {
  it('starts idle, and a start deals four prompts onto a fresh board', () => {
    const t = setup();
    expect(t.game().phase).toBe('IDLE');
    t.start();
    expect(t.game().phase).toBe('PLAYING');
    expect(t.game().board).toEqual(ONE_TWO);
    expect(Object.keys(t.game().prompts)).toEqual(['left', 'down', 'up', 'right']);
    expect(logs).toContainEqual(['info', '2048.started', expect.objectContaining({ stage: 2, step: '1', vocabulary: 'staff', clefs: 'grand' })]);
  });

  it('follows the child\'s start step before the first move, and holds the step after it', () => {
    const t = setup();
    t.start();
    expect(t.game().level.stepId).toBe('1');
    const before = t.game().prompts;

    t.update({ addressingPolicy: policy('3') });
    expect(t.game().level.stepId).toBe('3');
    expect(t.game().prompts).not.toEqual(before);
    expect(t.game().prompts.up.pitches).toHaveLength(2);

    t.play('right');
    expect(t.game().moves).toEqual(['right']);
    t.update({ addressingPolicy: policy('5') });
    expect(t.game().level.stepId).toBe('3');
  });

  it('logs a rematch at the step it will play, not the finished run\'s', () => {
    const t = setup({ board: ONE_FROM_2048 });
    t.start();
    t.play('left');
    expect(t.game().phase).toBe('COMPLETE');
    t.update({ addressingPolicy: policy('3') });
    logs.length = 0;
    t.start();
    expect(t.game().level.stepId).toBe('3');
    expect(logs).toContainEqual(['info', '2048.started', expect.objectContaining({ step: '3', stage: 4 })]);
  });

  it('a blocked direction keeps the board and the prompts', () => {
    const t = setup();
    t.start();
    const { board, prompts } = t.game();
    t.play('left');
    expect(t.game().board).toEqual(board);
    expect(t.game().prompts).toEqual(prompts);
    expect(t.game().moves).toEqual([]);
  });

  it('reports each blocked try, so the board can nudge, and a new run starts the count again', () => {
    const t = setup();
    t.start();
    expect(t.game().blocked).toEqual({ direction: null, count: 0 });
    const runId = t.game().runId;
    expect(runId).toBeTruthy();
    t.play('left');
    expect(t.game().blocked).toEqual({ direction: 'left', count: 1 });
    t.play('up');
    expect(t.game().blocked).toEqual({ direction: 'up', count: 2 });
    t.start();
    expect(t.game().runId).not.toBe(runId);
    expect(t.game().blocked).toEqual({ direction: null, count: 0 });
  });

  it('a move slides, adds a tile, records the direction and deals all four again', () => {
    const t = setup();
    t.start();
    const before = t.game().prompts;
    t.play('right');
    const { board, moves, prompts } = t.game();
    expect(board[3]).toBe(2);
    expect(board.filter(Boolean)).toHaveLength(2);
    expect(moves).toEqual(['right']);
    for (const slot of ['left', 'down', 'up', 'right']) expect(prompts[slot]).not.toEqual(before[slot]);
  });

  it('a 2048 tile wins, and the record is saved once and handed to the match gate', async () => {
    const registerCompletion = vi.fn();
    const t = setup({ board: ONE_FROM_2048, gate: { armed: false, registerCompletion } });
    t.start();
    t.play('left');
    expect(t.game().phase).toBe('COMPLETE');
    expect(t.game().bestTile).toBe(2048);
    expect(t.game().score).toBe(2048);
    await act(async () => {});

    expect(saveGame).toHaveBeenCalledTimes(1);
    const [learner, record] = saveGame.mock.calls[0];
    expect(learner).toBe('learner_1');
    expect(record).toEqual({
      game_id: expect.any(String),
      moves: ['left'],
      result: 'win',
      level: 2,
      ranked: false,
      completed: true,
      played_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      score: 2048,
      best_tile: 2048,
    });
    expect(registerCompletion).toHaveBeenCalledWith(saveGame.mock.results[0].value);
    expect(logs).toContainEqual(['info', '2048.over', { result: 'win', moves: 1, bestTile: 2048 }]);

    t.update({ addressingPolicy: policy('2') });
    await act(async () => {});
    expect(saveGame).toHaveBeenCalledTimes(1);
  });

  it('no move left loses', async () => {
    const t = setup({ board: ONE_FROM_LOSS });
    t.start();
    t.play('up');
    expect(t.game().phase).toBe('GAME_OVER');
    await act(async () => {});
    expect(saveGame).toHaveBeenCalledTimes(1);
    expect(saveGame.mock.calls[0][1]).toMatchObject({ result: 'loss', moves: ['up'], best_tile: 128 });
  });

  it('a guest saves nothing', async () => {
    const registerCompletion = vi.fn();
    const t = setup({ board: ONE_FROM_2048, policy: policy(null, null), gate: { armed: false, registerCompletion } });
    t.start();
    t.play('left');
    expect(t.game().phase).toBe('COMPLETE');
    await act(async () => {});
    expect(saveGame).not.toHaveBeenCalled();
    expect(registerCompletion).not.toHaveBeenCalled();
  });

  it('a save that comes back empty leaves the result standing, and the next run starts', async () => {
    saveGame.mockResolvedValue(null);
    const t = setup({ board: ONE_FROM_2048 });
    t.start();
    const firstRun = t.game();
    t.play('left');
    await act(async () => {});
    expect(t.game().phase).toBe('COMPLETE');
    expect(logs.some(([level, event]) => level === 'warn' && event === '2048.save-failed')).toBe(true);

    t.start();
    expect(t.game().phase).toBe('PLAYING');
    expect(t.game().moves).toEqual([]);
    expect(t.game().score).toBe(0);
    t.play('left');
    await act(async () => {});
    expect(saveGame).toHaveBeenCalledTimes(2);
    expect(saveGame.mock.calls[1][1].game_id).not.toBe(saveGame.mock.calls[0][1].game_id);
    expect(firstRun.phase).toBe('PLAYING');
  });
});

// --- Save, resume, and ending a game early ---

const flush = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const open = async (t) => { await act(async () => { t.game().openGame(); }); await flush(); };
const checkpoint = (owner) => JSON.parse(localStorage.getItem(checkpointKey(owner)) || 'null')?.record ?? null;

/** A fresh mount, as a reload or a return from "Games" makes it. */
async function remount(options = {}) {
  const t = setup(options);
  await open(t);
  return t;
}

describe('use2048Game: saving', () => {
  it('saves after every move: the tablet at once, the server a moment later, per player', async () => {
    const t = setup();
    t.start();
    t.play('right');
    expect(checkpoint('learner_1')).toMatchObject({
      game_id: t.game().runId, user_id: 'learner_1', moves: ['right'], board: t.game().board, score: 0,
    });
    t.play('left');
    expect(checkpoint('learner_1').moves).toEqual(['right', 'left']);
    expect(server.saveProgress).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS); });
    expect(server.saveProgress).toHaveBeenCalledTimes(1);
    expect(server.saveProgress.mock.calls[0][0]).toMatchObject({ moves: ['right', 'left'], ended_by: 'in_progress', user_id: 'learner_1' });
    expect(checkpoint('learner_2')).toBeNull();
  });

  it('a page that goes away sends what is pending by beacon; leaving the game sends it too', async () => {
    const t = setup();
    t.start();
    t.play('right');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(server.beaconProgress).toHaveBeenCalledTimes(1);
    t.play('left');
    t.unmount();
    expect(server.saveProgress).toHaveBeenLastCalledWith(expect.objectContaining({ moves: ['right', 'left'] }));
  });

  it('a guest keeps the tablet checkpoint only — the server is never asked or told', async () => {
    const t = setup({ policy: policy(null, 'guest') });
    await open(t);
    t.play('right');
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS * 2); });
    t.unmount();
    expect(server.fetchResumable).not.toHaveBeenCalled();
    expect(server.saveProgress).not.toHaveBeenCalled();
    expect(checkpoint(null)).toMatchObject({ user_id: null, moves: ['right'] });
    const back = await remount({ policy: policy(null, 'guest') });
    expect(back.game().moves).toEqual(['right']);
    expect(server.fetchResumable).not.toHaveBeenCalled();
  });
});

describe('use2048Game: resuming', () => {
  async function playedRun() {
    const t = setup();
    await open(t);
    t.play('right');
    t.play('left');
    const snapshot = { runId: t.game().runId, board: t.game().board, score: t.game().score, moves: t.game().moves };
    return { t, snapshot };
  }

  it('a reload mid-game picks up the same board, score and moves — without replaying or recounting them', async () => {
    const { t, snapshot } = await playedRun();
    t.unmount();
    logs.length = 0;
    const back = await remount();
    expect(back.game()).toMatchObject({ phase: 'PLAYING', ...snapshot });
    expect(logs.filter(([, event]) => event === '2048.move')).toHaveLength(0);
    expect(logs.filter(([, event]) => event === '2048.started')).toHaveLength(0);
    expect(logs).toContainEqual(['info', '2048.resume.decision', expect.objectContaining({ chosen: 'local', moves: 2 })]);
    back.play('right');
    expect(back.game().moves).toEqual([...snapshot.moves, 'right']);
    expect(logs.filter(([, event]) => event === '2048.move').map(([, , d]) => d.moves)).toEqual([3]);
  });

  it('a reload before the server heard of the last move keeps that move (the tablet copy continues the server\'s)', async () => {
    const { t, snapshot } = await playedRun();
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS); });
    t.play('right'); // the reload lands inside the debounce: the server has 2 moves, the tablet 3
    const three = t.game().moves;
    expect(server.slots.get(snapshot.runId).moves).toHaveLength(2);
    // No unmount flush: a reload does not run React cleanups.
    const back = await remount();
    expect(back.game().moves).toEqual(three);
  });

  it('cleared storage, a crash or another screen: the server copy is the game', async () => {
    const { t, snapshot } = await playedRun();
    t.unmount();
    localStorage.clear();
    const back = await remount();
    expect(back.game()).toMatchObject({ phase: 'PLAYING', ...snapshot });
    expect(logs).toContainEqual(['info', '2048.resume.decision', expect.objectContaining({ chosen: 'server' })]);
  });

  it('a torn tablet write gives way to the server copy', async () => {
    const { t, snapshot } = await playedRun();
    t.unmount();
    localStorage.setItem(checkpointKey('learner_1'), '{"record":');
    const back = await remount();
    expect(back.game()).toMatchObject(snapshot);
  });

  it('server unreachable: the tablet copy is used; with none, a new game starts', async () => {
    const { t, snapshot } = await playedRun();
    t.unmount();
    server.fetchResumable = vi.fn(async () => null);
    const back = await remount();
    expect(back.game()).toMatchObject(snapshot);
    back.unmount();

    localStorage.clear();
    const fresh = await remount();
    expect(fresh.game().phase).toBe('PLAYING');
    expect(fresh.game().moves).toEqual([]);
    expect(fresh.game().runId).not.toBe(snapshot.runId);
  });

  it('a server that never answers is waited for 3 s, then the tablet copy is used', async () => {
    const { t, snapshot } = await playedRun();
    t.unmount();
    server.fetchResumable = vi.fn(() => new Promise(() => {}));
    const back = setup();
    await act(async () => { back.game().openGame(); });
    expect(back.game().phase).toBe('IDLE');
    expect(back.game().resuming).toBe(true);
    await act(async () => { vi.advanceTimersByTime(SERVER_ASK_TIMEOUT_MS); });
    await flush();
    expect(back.game()).toMatchObject({ phase: 'PLAYING', ...snapshot, resuming: false });
    expect(logs).toContainEqual(['warn', '2048.resume.server-timeout', expect.any(Object)]);
  });

  it('a board saved at another reading step resumes at the step it was played at', async () => {
    const { t, snapshot } = await playedRun();
    expect(t.game().level.stepId).toBe('1');
    t.unmount();
    const back = await remount({ policy: policy('5') });
    expect(back.game()).toMatchObject(snapshot);
    expect(back.game().level.stepId).toBe('1');
    // The prompts are dealt at that step: single notes, not step 5's three.
    expect(back.game().prompts.up.pitches).toHaveLength(1);
    const fresh = setup({ policy: policy('5') });
    fresh.start();
    expect(fresh.game().level.stepId).toBe('5');
  });

  it('a finished game is never resumed, even when the server copy never heard it finished', async () => {
    const t = setup({ board: ONE_FROM_LOSS });
    await act(async () => { t.game().openGame(); });
    await flush();
    t.start(); // the losing board
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS); });
    t.play('up');
    expect(t.game().phase).toBe('GAME_OVER');
    const lost = t.game().runId;
    expect(checkpoint('learner_1')).toBeNull();
    // The server still holds an open copy (the finish was never filed there).
    server.slots.set(lost, recordOf({ ...t.game(), runId: lost, moves: ['right'], board: ONE_TWO, score: 0, dealSeed: 1 }, { userId: 'learner_1' }));
    t.unmount();
    const back = await remount();
    expect(back.game().runId).not.toBe(lost);
    expect(back.game().moves).toEqual([]);
    expect(logs).toContainEqual(['warn', '2048.resume.server-copy-unusable', expect.objectContaining({ reason: 'closed-here' })]);
  });
});

describe('use2048Game: switching player', () => {
  it('a game with moves stays its player\'s: the next player neither sees it nor gets it saved under their name', async () => {
    const t = setup();
    await open(t);
    t.play('right');
    const board = t.game().board;
    t.update({ addressingPolicy: policy(null, 'learner_2') });
    await flush();
    expect(t.game().board).toEqual(board);
    expect(logs).toContainEqual(['warn', '2048.resume.late-identity-ignored', { from: 'learner_1', to: 'learner_2' }]);
    t.play('left');
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS); });
    expect(checkpoint('learner_1').moves).toEqual(['right', 'left']);
    expect(checkpoint('learner_2')).toBeNull();
    expect(server.saveProgress.mock.calls.every(([record]) => record.user_id === 'learner_1')).toBe(true);
    t.unmount();

    const second = await remount({ policy: policy(null, 'learner_2') });
    expect(second.game().moves).toEqual([]);
    second.play('right');
    second.unmount();
    const first = await remount();
    expect(first.game().moves).toEqual(['right', 'left']);
  });

  it('before the first move, the new player gets their own saved game', async () => {
    const mine = setup({ policy: policy(null, 'learner_2') });
    await open(mine);
    mine.play('down');
    const theirs = mine.game().runId;
    mine.unmount();

    const t = setup();
    await open(t);
    expect(t.game().moves).toEqual([]);
    t.update({ addressingPolicy: policy(null, 'learner_2') });
    await flush();
    expect(t.game().runId).toBe(theirs);
    expect(t.game().moves).toEqual(['down']);
  });
});

describe('use2048Game: ending a game early', () => {
  it('asks first; keep playing changes nothing, and no key moves the board while it asks', async () => {
    const t = setup();
    await open(t);
    t.play('right');
    act(() => { t.game().askEnd(); });
    expect(t.game().endAsked).toBe(true);
    const board = t.game().board;
    t.play('left');
    expect(t.game().board).toEqual(board);
    act(() => { t.game().keepPlaying(); });
    expect(t.game().endAsked).toBe(false);
    expect(t.game().phase).toBe('PLAYING');
    t.play('left');
    expect(t.game().moves).toEqual(['right', 'left']);
    expect(server.archiveGame).not.toHaveBeenCalled();
  });

  it('ending records score and best tile as resigned — no day credit, no match completion — and closes the game', async () => {
    const registerCompletion = vi.fn();
    const t = setup({ gate: { armed: true, registerCompletion, requestRematch: vi.fn() } });
    await open(t);
    t.play('right');
    t.play('left');
    const { runId, score, bestTile } = t.game();
    act(() => { t.game().askEnd(); });
    act(() => { t.game().confirmEnd(); t.game().confirmEnd(); }); // a double tap
    await flush();
    expect(t.game().phase).toBe('ENDED');
    expect(server.archiveGame).toHaveBeenCalledTimes(1);
    expect(server.archiveGame.mock.calls[0][0]).toMatchObject({
      game_id: runId, user_id: 'learner_1', ended_by: 'resigned', completed: false, score, best_tile: bestTile, moves: ['right', 'left'],
    });
    expect(saveGame).not.toHaveBeenCalled();
    expect(registerCompletion).not.toHaveBeenCalled();
    expect(checkpoint('learner_1')).toBeNull();
    // Nothing pending is sent after the end, so nothing reopens it.
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS * 2); });
    t.unmount();
    expect(server.saveProgress).not.toHaveBeenCalled();

    const back = await remount();
    expect(back.game().runId).not.toBe(runId);
    expect(back.game().moves).toEqual([]);
  });

  it('an ended game stays ended when its archive never reached the server', async () => {
    const t = setup();
    await open(t);
    t.play('right');
    act(() => { vi.advanceTimersByTime(PROGRESS_DEBOUNCE_MS); });
    const { runId } = t.game();
    server.archiveGame = vi.fn(async () => null);
    act(() => { t.game().askEnd(); });
    act(() => { t.game().confirmEnd(); });
    await flush();
    t.unmount();
    expect(server.slots.get(runId).ended_by).toBe('in_progress');
    const back = await remount();
    expect(back.game().runId).not.toBe(runId);
  });

  it('a game with no moves ends without an archive, and nothing asks once the game is over', async () => {
    const t = setup();
    await open(t);
    act(() => { t.game().askEnd(); });
    act(() => { t.game().confirmEnd(); });
    expect(t.game().phase).toBe('ENDED');
    expect(server.archiveGame).not.toHaveBeenCalled();
    act(() => { t.game().askEnd(); });
    expect(t.game().endAsked).toBe(false);
  });
});

describe('use2048Game: this game\'s clock', () => {
  const tick = (seconds) => act(() => { vi.advanceTimersByTime(seconds * 1000); });

  it('counts present seconds since New game, not idle ones, and only while the game is being played', async () => {
    const t = setup();
    await open(t);
    activitySignal.bump();
    tick(30);
    expect(t.game().playSeconds).toBe(30);
    tick(120); // nobody at the keys: the count stops 90 s after the last activity
    expect(t.game().playSeconds).toBe(89);
    activitySignal.bump();
    tick(10);
    expect(t.game().playSeconds).toBe(99);
    act(() => { t.game().askEnd(); });
    act(() => { t.game().confirmEnd(); });
    activitySignal.bump();
    tick(30);
    expect(t.game().playSeconds).toBe(99);
  });

  it('a move is presence too, off the kiosk where nothing else reports it', async () => {
    const t = setup();
    await open(t);
    tick(200);
    const before = t.game().playSeconds;
    t.play('right');
    tick(5);
    expect(t.game().playSeconds).toBeGreaterThan(before);
  });

  it('is saved with the game and picked up again — leaving and a reload do not reset it, time away is not counted', async () => {
    const t = setup();
    await open(t);
    activitySignal.bump();
    t.play('right');
    tick(40);
    const played = t.game().playSeconds;
    t.unmount();
    expect(server.saveProgress).toHaveBeenLastCalledWith(expect.objectContaining({ play_seconds: played }));
    expect(checkpoint('learner_1').play_seconds).toBe(played);
    tick(600); // away
    const back = await remount();
    expect(back.game().playSeconds).toBe(played);
    activitySignal.bump();
    tick(5);
    expect(back.game().playSeconds).toBe(played + 5);
  });

  it('a new game starts its clock at zero', async () => {
    const t = setup();
    await open(t);
    activitySignal.bump();
    tick(20);
    t.start();
    expect(t.game().playSeconds).toBe(0);
  });

  it('time up today: the board left behind resumes the next day, clock and all', async () => {
    const t = setup();
    await open(t);
    activitySignal.bump();
    t.play('right');
    t.play('left');
    tick(30);
    const left = { runId: t.game().runId, board: t.game().board, moves: t.game().moves, playSeconds: t.game().playSeconds };
    t.unmount(); // the time-up screen takes the game's place
    vi.setSystemTime(Date.now() + 20 * 60 * 60 * 1000); // tomorrow: the tablet copy is past six hours
    const back = await remount();
    expect(back.game()).toMatchObject(left);
    expect(logs).toContainEqual(['info', '2048.resume.decision', expect.objectContaining({ chosen: 'server' })]);
  });
});

describe('use2048Game: the reading ladder', () => {
  /** One real move, whichever direction moves. */
  const moveOnce = (t) => {
    const before = t.game().moves.length;
    for (const dir of ['right', 'down', 'left', 'up']) {
      t.play(dir);
      if (t.game().moves.length > before) return dir;
    }
    throw new Error('no move');
  };

  it('every game starts at the child\'s start step, and the day\'s finished games do not move it', () => {
    const at = (completedGames) => {
      const t = setup({ policy: addressingPolicyFor({ config: { enabled: true, users: { learner_1: { readingLadder: { start: 'B' } } } }, learnerId: 'learner_1', completedGames }) });
      t.start();
      return t.game().level.stepId;
    };
    expect([at(0), at(5)]).toEqual(['B', 'B']);
  });

  it('climbs one step every N moves, says so once, and never past the cap', () => {
    const t = setup({ policy: policy('A', 'learner_1', { climbEveryMoves: 2 }) });
    t.update({ addressingPolicy: addressingPolicyFor({ config: { enabled: true, readingLadder: { climbEveryMoves: 2 }, users: { learner_1: { readingLadder: { start: 'A', cap: 'B' } } } }, learnerId: 'learner_1' }) });
    t.start();
    expect(t.game().ladder).toMatchObject({ stepId: 'A', stepMoves: 0, climbEveryMoves: 2, climbedAt: null });
    moveOnce(t);
    expect(t.game().ladder).toMatchObject({ stepId: 'A', stepMoves: 1 });
    moveOnce(t);
    expect(t.game().level.stepId).toBe('B');
    expect(t.game().ladder).toMatchObject({ stepId: 'B', stepMoves: 0, climbedAt: 2, label: 'Treble' });
    expect(logs).toContainEqual(['info', '2048.step-up', expect.objectContaining({ from: 'A', to: 'B', moves: 2 })]);
    moveOnce(t);
    moveOnce(t);
    moveOnce(t);
    expect(t.game().level.stepId).toBe('B'); // the cap
    expect(t.game().ladder.climbedAt).toBe(2);
  });

  it('a resumed game keeps the step and the moves made at it', async () => {
    const climbing = addressingPolicyFor({ config: { enabled: true, readingLadder: { climbEveryMoves: 2 }, users: { learner_1: { readingLadder: { start: '1' } } } }, learnerId: 'learner_1' });
    const t = setup({ policy: climbing });
    await open(t);
    moveOnce(t);
    moveOnce(t);
    moveOnce(t);
    expect(t.game().ladder).toMatchObject({ stepId: '2', stepMoves: 1 });
    t.unmount();
    expect(checkpoint('learner_1').ladder).toEqual({ step_id: '2', step_moves: 1, climbed_at: 2 });
    const back = await remount({ policy: climbing });
    expect(back.game().ladder).toMatchObject({ stepId: '2', stepMoves: 1, climbedAt: 2 });
    expect(back.game().level.stepId).toBe('2');
    moveOnce(back);
    expect(back.game().level.stepId).toBe('3');
  });

  it('the chord track is unchanged: chord names, no ladder', () => {
    const t = setup({ policy: addressingPolicyFor({ config: { enabled: true, defaults: { vocabulary: 'chords' }, users: { learner_1: {} } }, learnerId: 'learner_1' }) });
    t.start();
    expect(t.game().level.vocabulary).toBe('chords');
    expect(t.game().ladder).toBeNull();
    expect(t.game().prompts.up.kind).toBe('chord');
  });

  it('where no touch button asks, a move answers "End this game?" with "keep playing"', () => {
    boards.next = ONE_TWO;
    const view = renderHook((p) => use2048Game({ ...p, rng: () => 0.1, movesAnswerEnd: true }), {
      initialProps: { activeNotes: NO_NOTES, addressingPolicy: policy() },
    });
    act(() => { view.result.current.startGame(); });
    act(() => { view.result.current.askEnd(); });
    expect(view.result.current.endAsked).toBe(true);
    view.rerender({ activeNotes: notes(view.result.current.prompts.right.pitches), addressingPolicy: policy() });
    act(() => { vi.advanceTimersByTime(STAFF_SETTLE_MS); });
    view.rerender({ activeNotes: NO_NOTES, addressingPolicy: policy() });
    expect(view.result.current.endAsked).toBe(false);
    expect(view.result.current.moves).toEqual(['right']);
    expect(view.result.current.phase).toBe('PLAYING');
  });
});

describe('use2048Game: input paused (the launcher is over the game)', () => {
  it('a played card does not move while paused', () => {
    boards.next = ONE_TWO;
    const view = renderHook((p) => use2048Game({ ...p, rng: () => 0.1 }), {
      initialProps: { activeNotes: NO_NOTES, addressingPolicy: policy(), inputPaused: false },
    });
    act(() => { view.result.current.startGame(); });
    const pitches = view.result.current.prompts.right.pitches;
    view.rerender({ activeNotes: NO_NOTES, addressingPolicy: policy(), inputPaused: true });
    view.rerender({ activeNotes: notes(pitches), addressingPolicy: policy(), inputPaused: true });
    act(() => { vi.advanceTimersByTime(STAFF_SETTLE_MS); });
    view.rerender({ activeNotes: NO_NOTES, addressingPolicy: policy(), inputPaused: true });
    expect(view.result.current.moves).toEqual([]);
  });
});
