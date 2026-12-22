// A chess win from the keys to the weekly level contest: the real board plays
// it, the real API files it, and the real evidence provider reads it back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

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
  archiveGame: vi.fn(async () => null),
  beaconArchive: vi.fn(() => true),
  fetchLadder: vi.fn(async () => null),
  saveGameProgress: vi.fn(async () => null),
  beaconProgress: vi.fn(() => true),
  fetchResumableGame: vi.fn(async () => ({ game: null, window_days: 3 })),
}));

import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { saveYaml } from '../../../../../__backend/src/0_system/utils/FileIO.mjs';
import { createChessRouter } from '../../../../games/chess/server/api/chess.mjs';
import { createChessArchiveStore } from '../../../../games/chess/server/composition/runtime.mjs';
import { createPianoAchievementEvidence } from '../../server/composition/achievements.mjs';
import { PianoChessGame } from './PianoChessGame.jsx';
import { archiveGame, fetchLadder, requestOpponentMove } from './chessApi.js';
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
  requestOpponentMove.mockReset();
  vi.useFakeTimers({ now: new Date('2026-11-04T18:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });

/** Plays the mate at the keys and returns the record the board sends to the archive. */
async function winAtTheKeys(user, level, { reply, reloadAfterReply = false }) {
  fetchLadder.mockResolvedValue({ unlocked_through: level, roster: [], current: { level, name: 'Rival' } });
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
  await pass(50);
  await play('d1', 'd2');
  await pass(8_000); // the opponent's think time and its reply
  if (reloadAfterReply) {
    view.unmount();
    archiveGame.mockClear();
    view = render(board());
    await pass(50);
  }
  await play('b1', 'b8');
  view.unmount();
  const records = archiveGame.mock.calls.map(([record]) => record);
  archiveGame.mockClear();
  expect(records).toHaveLength(1);
  return records[0];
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
  const evidence = await createPianoAchievementEvidence({ configService, dataService }).week({
    learnerIds: ['kid-a', 'kid-b'], week: { from: '2026-11-02', to: '2026-11-08' }, today: '2026-11-09',
    schoolMs: { fromMs: FROM, toMs: FROM + 168 * H }, studyDay: (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10),
  });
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
});
