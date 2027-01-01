// A chess win from the keys to the weekly level contest: the real board plays
// it, the real API files it, and the real evidence provider reads it back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const { notes } = vi.hoisted(() => ({ notes: { held: new Map() } }));
vi.mock('../PianoKiosk/PianoMidiContext.jsx', () => {
  const midi = () => ({ connected: true, status: 'connected' });
  const playing = () => ({ activeNotes: notes.held, noteHistory: [] });
  return { usePianoMidi: midi, usePianoMidiNotes: playing, usePianoMidiOptional: midi, usePianoMidiNotesOptional: playing };
});
vi.mock('./chessApi.js', () => ({
  requestOpponentMove: vi.fn(),
  requestOpponentQuip: vi.fn(async () => null),
  requestBestMove: vi.fn(async () => null),
  fetchChessConfig: vi.fn(async () => null),
  saveChessConfig: vi.fn(async () => null),
  saveGameRecord: vi.fn(async () => null),
  archiveGame: vi.fn(async () => ({ archived: true })),
  beaconArchive: vi.fn(() => true),
  fetchLadder: vi.fn(async () => null),
  saveGameProgress: vi.fn(async () => null),
  beaconProgress: vi.fn(() => true),
  fetchResumableGame: vi.fn(async () => ({ game: null, window_days: 3 })),
}));

import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { saveYaml } from '../../../../../__backend/src/0_system/utils/FileIO.mjs';
import { DEFAULT_LADDER_POLICY } from '../../../../games/chess/portable/ladder.mjs';
import { createChessRouter } from '../../../../games/chess/server/api/chess.mjs';
import { createChessLadderService } from '../../../../games/chess/server/application/ChessLadderService.mjs';
import { createChessResumeService } from '../../../../games/chess/server/application/ChessResumeService.mjs';
import { createChessArchiveStore } from '../../../../games/chess/server/adapters/persistence/ChessArchiveStore.mjs';
import { createPianoAchievementEvidence } from '../../server/composition/achievements.mjs';
import { PianoChessGame } from './PianoChessGame.jsx';
import { archiveGame, fetchLadder, fetchResumableGame, requestOpponentMove, saveGameProgress, saveGameRecord } from './chessApi.js';
import { DEFAULT_CHORD_SCHEME, squareToChord } from './chordAddress.js';

const H = 3_600_000;
const FROM = Date.parse('2026-11-02T04:00:00Z');
// White: Kd1, Ra7, Rb1. Black: Kg8, which can only step to f8 or h8; Rb8 then mates.
const MATE_IN_TWO_FEN = '6k1/R7/8/8/8/8/8/1R1K4 w - - 0 1';
const SERVED = { from: 'g8', to: 'h8', san: 'Kh8', engine: 'stockfish' };

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-ranked-'));
  localStorage.clear();
  archiveGame.mockClear();
  saveGameProgress.mockClear();
  requestOpponentMove.mockReset();
  vi.useFakeTimers({ now: new Date('2026-11-04T18:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });

/** One player at the board. `reply` is what the server answers; null is no answer. */
function seat(user, level, reply) {
  fetchLadder.mockResolvedValue({ unlocked_through: level, roster: [], current: { level, name: 'Rival' }, policy: DEFAULT_LADDER_POLICY });
  requestOpponentMove.mockImplementation(async () => (reply ? { ...reply, opponent: { source: 'ladder', level } } : null));
  const board = () => <PianoChessGame fen={MATE_IN_TWO_FEN} currentUser={user} gameConfig={{ addressing: { shuffle: 'never' } }} />;
  let view = render(board());
  const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const press = async (keys) => {
    notes.held = new Map(keys.map((note) => [note, { velocity: 80 }]));
    view.rerender(board());
    await pass(300);
    notes.held = new Map();
    view.rerender(board());
    await pass(100);
  };
  const play = async (from, to) => {
    for (const square of [from, from, to]) await press(squareToChord(square, DEFAULT_CHORD_SCHEME).pitch_classes.map((pc) => 60 + pc));
  };
  return {
    pass,
    hint: () => press([60, 61, 62]),
    /** The first move, and the opponent's think time and reply. */
    async open() { await pass(50); await play('d1', 'd2'); await pass(8_000); },
    leave() { view.unmount(); },
    async comeBack() { archiveGame.mockClear(); view = render(board()); await pass(50); },
    /** The mate, and the record the board sends to the archive for it. */
    async mate() {
      await play('b1', 'b8');
      const records = archiveGame.mock.calls.map(([record]) => record);
      archiveGame.mockClear();
      expect(records).toHaveLength(1);
      expect(records[0].result).toBe('win');
      return records[0];
    },
  };
}

/** Plays the mate at the keys and returns the record the board sends to the archive. */
async function winAtTheKeys(user, level, { reply, reloadAfterReply = false }) {
  const player = seat(user, level, reply);
  await player.open();
  if (reloadAfterReply) { player.leave(); await player.comeBack(); }
  const record = await player.mate();
  player.leave();
  return record;
}

/**
 * Puts what the board has sent so far on the real server, and hands its answer
 * to the next launch: another screen, or this one with its storage cleared.
 */
async function moveToAnotherScreen(user) {
  let slot = null;
  const resumeService = createChessResumeService({
    readSlot: () => slot, readSlotForUpdate: () => ({ found: slot !== null, value: slot }), writeSlot: (_user, next) => { slot = JSON.parse(JSON.stringify(next)); }, now: () => new Date('2026-11-04T18:30:00Z'),
  });
  vi.useRealTimers();
  const app = express();
  app.use(express.json());
  app.use('/chess', createChessRouter({ engine: {}, configService: { read: async () => ({}) }, archiveStore: { save: async () => true }, resumeService }));
  for (const [record] of saveGameProgress.mock.calls) await request(app).post('/chess/progress').send(record);
  for (const [record] of archiveGame.mock.calls) await request(app).post('/chess/history').send(record);
  const { body } = await request(app).get(`/chess/users/${user}/resumable`);
  expect(body.game).not.toBeNull();
  fetchResumableGame.mockResolvedValueOnce(body);
  localStorage.clear();
  vi.useFakeTimers({ now: new Date('2026-11-04T18:31:00Z') });
}

/** Files each record through POST /history and returns the week's chess-level contest. */
async function contestAfter(records) {
  vi.useRealTimers();
  const dataService = {
    user: { resolveDir: (rel, id) => path.join(root, 'users', id, rel), read: () => null },
    household: {
      resolveDir: (rel) => path.join(root, 'household', rel),
      write: (rel, data) => { const file = path.join(root, 'household', rel); fs.mkdirSync(path.dirname(file), { recursive: true }); saveYaml(file, data); return true; },
    },
  };
  const configService = { getDataDir: () => root, getHouseholdAppConfig: () => ({}) };
  const app = express();
  app.use(express.json());
  app.use('/chess', createChessRouter({ engine: {}, configService: { read: async () => ({}) }, archiveStore: createChessArchiveStore({ dataService }) }));
  for (const record of records) expect((await request(app).post('/chess/history').send(record)).status).toBe(201);
  const provider = createPianoAchievementEvidence({ configService, dataService });
  const read = () => provider.week({
    learnerIds: ['kid-a', 'kid-b'], week: { from: '2026-11-02', to: '2026-11-08' }, today: '2026-11-09',
    schoolMs: { fromMs: FROM, toMs: FROM + 168 * H }, studyDay: (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10),
  });
  // The server has been reading the week for an hour.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - H);
  try { await read(); } finally { clock.mockRestore(); }
  const evidence = await read();
  return { standings: evidence.contests['chess-level'].standings.map((s) => [s.learnerId, s.value]), settled: evidence.contests['chess-level'].settled };
}

describe('a chess win and the weekly level gem', () => {
  it('one reply that did not come from the server keeps the win out; the lower ranked win leads', async () => {
    const offline = await winAtTheKeys('kid-a', 5, { reply: null });
    const ranked = await winAtTheKeys('kid-b', 3, { reply: SERVED });
    expect([offline, ranked].map((r) => [r.result, r.opponent.level, r.ranked])).toEqual([['win', 5, false], ['win', 3, true]]);
    expect(await contestAfter([offline, ranked])).toEqual({ standings: [['kid-b', 3]], settled: true });
  });

  it('a reload after that reply does not make the game ranked', async () => {
    const offline = await winAtTheKeys('kid-a', 5, { reply: null, reloadAfterReply: true });
    expect(offline).toMatchObject({ result: 'win', ranked: false });
    expect((await contestAfter([offline])).standings).toEqual([]);
  });

  it('a win the board calls a practice match is out; an old record with neither field counts', async () => {
    const won = await winAtTheKeys('kid-a', 5, { reply: SERVED });
    const practice = { ...won, help: { hints: 2, best_moves: 0, takebacks: 0 } };
    const { ranked, help, ...old } = { ...won, user_id: 'kid-b', opponent: { level: 2 } };
    expect([ranked, help.hints]).toEqual([true, 0]);
    expect((await contestAfter([practice, old])).standings).toEqual([['kid-b', 2]]);
  });

  /** Two hints, one past the ceiling: the second asks first, so it takes two presses. */
  const overHelp = async (player) => {
    await player.open();
    await player.hint();
    expect(screen.getByText('This match counts')).toBeTruthy();
    // The marks are up, so a further hint waits for the next move. A reload clears them.
    player.leave();
    await player.comeBack();
    expect(screen.getByText('This match counts')).toBeTruthy();
    await player.hint();
    await player.hint();
    expect(screen.getByText('Practice match')).toBeTruthy();
  };

  it('help taken before a reload still counts: the board says practice match, and the win loses to a lower one', async () => {
    const player = seat('kid-a', 5, SERVED);
    await overHelp(player);
    player.leave();
    await player.comeBack();
    expect(screen.getByText('Practice match')).toBeTruthy();
    const practice = await player.mate();
    player.leave();
    const clean = await winAtTheKeys('kid-b', 3, { reply: SERVED, reloadAfterReply: true });
    expect([practice, clean].map((r) => [r.ranked, r.help.hints])).toEqual([[true, 2], [true, 0]]);
    expect((await contestAfter([practice, clean])).standings).toEqual([['kid-b', 3]]);
  });

  it('a game picked up from the server copy alone keeps its help', async () => {
    const player = seat('kid-a', 5, SERVED);
    await overHelp(player);
    await player.pass(3_000); // no move follows the help; it is saved all the same
    archiveGame.mockClear();
    player.leave();
    archiveGame.mockClear(); // and the save on the way out is lost
    await moveToAnotherScreen('kid-a');
    await player.comeBack();
    expect(screen.getByText('Practice match')).toBeTruthy();
    const practice = await player.mate();
    player.leave();
    const clean = await winAtTheKeys('kid-b', 3, { reply: SERVED });
    expect(practice.help.hints).toBe(2);
    expect((await contestAfter([practice, clean])).standings).toEqual([['kid-b', 3]]);
  });

  it('a game picked up from the server copy alone stays unranked', async () => {
    const player = seat('kid-a', 5, null);
    await player.open();
    await player.pass(3_000);
    player.leave();
    await moveToAnotherScreen('kid-a');
    await player.comeBack();
    const offline = await player.mate();
    player.leave();
    const clean = await winAtTheKeys('kid-b', 3, { reply: SERVED });
    expect(offline.ranked).toBe(false);
    expect((await contestAfter([offline, clean])).standings).toEqual([['kid-b', 3]]);
  });

  it('the rematch after an offline, over-helped game counts, also when that one is reloaded', async () => {
    const player = seat('kid-a', 5, null);
    await overHelp(player);
    const out = await player.mate();
    requestOpponentMove.mockImplementation(async () => ({ ...SERVED, opponent: { source: 'ladder', level: 5 } }));
    fireEvent.click(screen.getByRole('button', { name: /new game/i }));
    await player.pass(200);
    expect(screen.getByText('This match counts')).toBeTruthy();
    await player.open();
    player.leave();
    await player.comeBack();
    const rematch = await player.mate();
    player.leave();
    expect([out, rematch].map((r) => [r.ranked, r.help.hints])).toEqual([[false, 2], [true, 0]]);
    expect((await contestAfter([out])).standings).toEqual([]);
    expect((await contestAfter([rematch])).standings).toEqual([['kid-a', 5]]);
  });
});

describe('a finished game never comes back from an older server copy', () => {
  /** The server's resume slot, archive and ladder, answering this board's own requests. */
  function onServer() {
    const server = { slot: null, archived: [], up: true, answers: true, ladder: { unlocked_through: 5, results: [] } };
    const ladderService = createChessLadderService({
      readConfig: async () => ({}), readProgress: () => server.ladder, readProgressForUpdate: () => ({ found: true, value: server.ladder }), writeProgress: (_user, next) => { server.ladder = JSON.parse(JSON.stringify(next)); return true; },
    });
    saveGameRecord.mockImplementation(async (user, record) => {
      if (server.ladderDown) return null;
      const ladder = await ladderService.recordGame(user, record);
      return server.ladderMute ? null : { saved: true, ladder };
    });
    const service = createChessResumeService({
      readSlot: () => server.slot, readSlotForUpdate: () => ({ found: server.slot !== null, value: server.slot }), writeSlot: (_user, next) => { server.slot = JSON.parse(JSON.stringify(next)); }, now: () => new Date(),
    });
    saveGameProgress.mockImplementation(async (record) => service.record(record));
    archiveGame.mockImplementation(async (record) => {
      if (!server.up) return null;
      server.archived.push(record);
      await service.record(record);
      return server.answers ? { archived: true } : null;
    });
    fetchResumableGame.mockImplementation(async (user) => {
      const { game, window_days } = await service.resumable(user);
      return { window_days, game: game && { game_id: game.gameId, pinned: game.pinned, age_ms: game.ageMs, record: game.record } };
    });
    return server;
  }
  afterEach(() => {
    saveGameRecord.mockImplementation(async () => null);
    saveGameProgress.mockImplementation(async () => null);
    archiveGame.mockImplementation(async () => ({ archived: true }));
    fetchResumableGame.mockImplementation(async () => ({ game: null, window_days: 3 }));
  });
  const newBoard = async (player) => {
    // The mate square is a fresh game's own: a resumed one would have the king on d2.
    await player.comeBack();
    await player.pass(3_000);
    return JSON.parse(localStorage.getItem('gaming:piano-chess:standing:kid-a')).game_ids ?? [];
  };

  it.each([
    ['the archive never arrived', { up: false, answers: true }],
    ['it arrived, but its answer did not', { up: true, answers: false }],
  ])('%s: the next launch is a new game, the archive is sent again, and the result is recorded once', async (_name, trouble) => {
    const server = onServer();
    saveGameRecord.mockClear();
    const player = seat('kid-a', 5, SERVED);
    await player.open();
    await player.pass(3_000); // the server has the game, two plies in
    expect(Object.values(server.slot.games).map((g) => g.state)).toEqual(['open']);
    Object.assign(server, trouble);
    const won = await player.mate();
    player.leave();
    expect(saveGameRecord).toHaveBeenCalledTimes(1);

    // Still failing: no old game, and nothing filed under the new one.
    expect(await newBoard(player)).toEqual([]);
    expect(archiveGame.mock.calls.map(([r]) => r.game_id)).toEqual([won.game_id]);
    player.leave();
    Object.assign(server, { up: true, answers: true });
    expect(await newBoard(player)).toEqual([]);
    expect(server.archived.at(-1)).toMatchObject({ game_id: won.game_id, result: 'win', ended_by: 'game_over' });
    expect(Object.values(server.slot.games).map((g) => g.state)).toEqual(['finished']);
    player.leave();
    // Received: not sent a third time.
    expect(await newBoard(player)).toEqual([]);
    expect(archiveGame).not.toHaveBeenCalled();
    player.leave();
    expect(saveGameRecord).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['neither request arrived', { up: false, ladderDown: true }, 0],
    ['both arrived, but their answers did not', { answers: false, ladderMute: true }, 1],
  ])('%s: the next launch sends the result again, and the ladder has the win once', async (_name, trouble, atFirst) => {
    const server = onServer();
    saveGameRecord.mockClear();
    const player = seat('kid-a', 5, SERVED);
    await player.open();
    await player.pass(3_000);
    Object.assign(server, trouble);
    const won = await player.mate();
    player.leave();
    expect(server.ladder.results).toHaveLength(atFirst);
    vi.setSystemTime(Date.now() + 12 * H);
    await newBoard(player); // still failing
    player.leave();
    Object.assign(server, { up: true, answers: true, ladderDown: false, ladderMute: false });
    await newBoard(player);
    player.leave();
    expect(server.ladder.results).toEqual([expect.objectContaining({ level: 5, result: 'win', counted: true, game_id: won.game_id })]);
    // Dated when it was won, not when it arrived.
    if (!atFirst) expect(server.ladder.results[0].at).toBe(won.ended_at);
    saveGameRecord.mockClear();
    await newBoard(player);
    player.leave();
    expect(saveGameRecord).not.toHaveBeenCalled();
  });
});
