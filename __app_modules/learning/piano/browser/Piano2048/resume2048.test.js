// @vitest-environment dayside-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { addressingPolicyFor } from '../game-platform/addressing/addressingPolicy.js';
import { readingLevelFor } from '../game-platform/addressing/readingLevel.js';
import { RESUME_MAX_IDLE_MS } from '../game-platform/runtime/resumeChoice.js';
import {
  checkpointKey, clearCheckpoint, isClosedHere, markClosedHere, readCheckpoint, recordOf, runFromRecord,
  writeCheckpoint,
} from './resume2048.js';

const LEVEL = readingLevelFor(addressingPolicyFor({ config: { enabled: true }, learnerId: 'learner_1' }), 'tiles-2048');
const BOARD = [2, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];
const NOW = Date.parse('2026-12-10T12:00:00Z');

const run = (overrides = {}) => ({
  phase: 'PLAYING', runId: 'run-1', board: BOARD, score: 12, moves: ['left', 'up'], level: LEVEL,
  dealSeed: 77, previousDeal: null, blocked: { direction: null, count: 0 }, startedAt: NOW - 60000, ...overrides,
});

beforeEach(() => localStorage.clear());

describe('recordOf', () => {
  it('is the chess progress shape, carrying the board that the moves alone cannot rebuild', () => {
    const record = recordOf(run(), { userId: 'learner_1', now: NOW });
    expect(record).toMatchObject({
      game_id: 'run-1', user_id: 'learner_1', moves: ['left', 'up'], ended_by: 'in_progress', completed: false,
      ranked: false, score: 12, best_tile: 4, board: BOARD, deal_seed: 77, reading_level: LEVEL,
      level: LEVEL.stage, ended_at: new Date(NOW).toISOString(), played_on: '2026-12-10',
    });
  });
  it('a guest record carries no user', () => {
    expect(recordOf(run(), { userId: null, endedBy: 'resigned', now: NOW })).toMatchObject({ user_id: null, ended_by: 'resigned' });
  });
});

describe('runFromRecord', () => {
  const back = (record, live = LEVEL) => runFromRecord(record, { liveLevel: live });

  it('round-trips a run, without replaying it', () => {
    const restored = back(recordOf(run(), { userId: 'learner_1', now: NOW }));
    expect(restored.ok).toBe(true);
    expect(restored.run).toMatchObject({
      phase: 'PLAYING', runId: 'run-1', board: BOARD, score: 12, moves: ['left', 'up'], level: LEVEL, dealSeed: 77,
    });
    expect(restored.levelFallback).toBe(false);
  });

  it('keeps the level the run moved at, even when today reads at another', () => {
    const other = { ...LEVEL, stage: LEVEL.stage + 1, tier: LEVEL.tier + 1 };
    const restored = back(recordOf(run({ level: other }), { userId: 'learner_1', now: NOW }));
    expect(restored.ok).toBe(true);
    expect(restored.run.level).toEqual(other);
  });

  it('a saved level that no longer deals takes today\'s, and keeps the board', () => {
    const restored = back({ ...recordOf(run(), { userId: 'learner_1', now: NOW }), reading_level: { vocabulary: 'kazoo' } });
    expect(restored.ok).toBe(true);
    expect(restored.levelFallback).toBe(true);
    expect(restored.run.level).toEqual(LEVEL);
    expect(restored.run.board).toEqual(BOARD);
  });

  it('a finished game is not resumed', () => {
    const won = [2048, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const stuck = [2, 4, 8, 16, 4, 8, 16, 32, 8, 16, 32, 64, 16, 32, 64, 128];
    const base = recordOf(run(), { userId: 'learner_1', now: NOW });
    expect(back({ ...base, board: won })).toEqual({ ok: false, reason: 'finished' });
    expect(back({ ...base, board: stuck })).toEqual({ ok: false, reason: 'finished' });
    expect(back({ ...base, completed: true })).toEqual({ ok: false, reason: 'finished' });
    expect(back({ ...base, ended_by: 'resigned' })).toEqual({ ok: false, reason: 'finished' });
  });

  it('refuses a record it cannot trust rather than half-restoring it', () => {
    const base = recordOf(run(), { userId: 'learner_1', now: NOW });
    expect(back({ ...base, board: [2, 3] }).reason).toBe('bad-board');
    expect(back({ ...base, board: [...BOARD.slice(0, 15), 3] }).reason).toBe('bad-board');
    expect(back({ ...base, moves: [] }).reason).toBe('no-moves');
    expect(back({ ...base, moves: ['left', 'sideways'] }).reason).toBe('bad-moves');
    expect(back({ ...base, score: -1 }).reason).toBe('bad-score');
    expect(back({ ...base, game_id: '' }).reason).toBe('no-game-id');
    expect(back(null).reason).toBe('no-record');
  });
});

describe('the tablet checkpoint', () => {
  it('is kept per player; a guest has the household one', () => {
    expect(checkpointKey('learner_1')).toBe('gaming:piano-2048:active:learner_1');
    expect(checkpointKey(null)).toBe('gaming:piano-2048:active:household');
    writeCheckpoint('learner_1', recordOf(run(), { userId: 'learner_1', now: NOW }));
    writeCheckpoint(null, recordOf(run({ runId: 'guest-run' }), { userId: null, now: NOW }));
    expect(readCheckpoint('learner_1', { liveLevel: LEVEL, now: NOW }).restored.run.runId).toBe('run-1');
    expect(readCheckpoint(null, { liveLevel: LEVEL, now: NOW }).restored.run.runId).toBe('guest-run');
    expect(readCheckpoint('learner_2', { liveLevel: LEVEL, now: NOW })).toEqual({ present: false });
  });

  it('says how long it has been idle, for the six-hour rule', () => {
    writeCheckpoint('learner_1', recordOf(run(), { userId: 'learner_1', now: NOW }));
    const local = readCheckpoint('learner_1', { liveLevel: LEVEL, now: NOW + 5000 });
    expect(local).toMatchObject({ present: true, unreadable: false, finished: false, idleMs: 5000, maxIdleMs: RESUME_MAX_IDLE_MS });
  });

  it('a torn write is unreadable, a finished board is finished', () => {
    localStorage.setItem(checkpointKey('learner_1'), '{"record":');
    expect(readCheckpoint('learner_1', { liveLevel: LEVEL, now: NOW })).toMatchObject({ present: true, unreadable: true });
    writeCheckpoint('learner_1', { ...recordOf(run(), { userId: 'learner_1', now: NOW }), completed: true });
    expect(readCheckpoint('learner_1', { liveLevel: LEVEL, now: NOW })).toMatchObject({ present: true, unreadable: false, finished: true });
    clearCheckpoint('learner_1');
    expect(readCheckpoint('learner_1', { liveLevel: LEVEL, now: NOW })).toEqual({ present: false });
  });

  it('remembers the games closed on this tablet, per player', () => {
    markClosedHere('learner_1', 'run-1');
    expect(isClosedHere('learner_1', 'run-1')).toBe(true);
    expect(isClosedHere('learner_2', 'run-1')).toBe(false);
    for (let i = 0; i < 20; i += 1) markClosedHere('learner_1', `later-${i}`);
    expect(isClosedHere('learner_1', 'later-19')).toBe(true);
    expect(isClosedHere('learner_1', 'run-1')).toBe(false); // bounded
  });
});
