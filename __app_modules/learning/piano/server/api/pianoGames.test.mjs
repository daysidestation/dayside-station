// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createPianoGamesRouter } from "./pianoGames.mjs";

function appFor(container, nativeRouters = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano-games', createPianoGamesRouter({ pianoGames: container, nativeRouters }));
  return app;
}

test('translates a game move request into the application contract', async () => {
  let captured;
  const app = appFor({
    chooseMove: async (gameId, value) => {
      captured = { gameId, value };
      return { move: { column: 3 }, opponent: { level: 1 } };
    },
  });
  const response = await request(app).post('/api/v1/piano-games/connect-four/move?user=kid').send({
    transcript: { moves: [2] }, level: 9, gameId: 'match-1',
  });
  assert.equal(response.status, 200);
  assert.equal(captured.gameId, 'connect-four');
  assert.equal(captured.value.userId, 'kid');
  assert.equal(response.body.move.column, 3);
});

test('mounts Piano-native family routers before the generic route', async () => {
  const chess = express.Router();
  chess.post('/move', (_req, res) => res.json({ from: 'e2', to: 'e4' }));
  const app = appFor({ chooseMove: async () => { throw new Error('generic should not run'); } }, { chess });
  const response = await request(app).post('/api/v1/piano-games/chess/move').send({});
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { from: 'e2', to: 'e4' });
});

test('serves the learner board-game count for the current study day', async () => {
  const app = appFor({
    boardGameDay: (userId) => ({ studyDate: '2026-08-28', completedGames: userId === 'User_4' ? 4 : 0 }),
  });
  const response = await request(app).get('/api/v1/piano-games/day/current?user=User_4');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { studyDate: '2026-08-28', completedGames: 4 });
});

test('translates the shared dialogue contract without renaming transcript fields', async () => {
  let captured;
  const app = appFor({
    dialogue: async (gameId, value) => {
      captured = { gameId, value };
      return { eventId: 'match-1:2', quip: 'Your turn.', source: 'fallback', fallbackReason: 'disabled' };
    },
  });
  const body = {
    sessionId: 'match-1', ply: 2, level: 1, playerSide: 1,
    transcript: { moves: [3, 2] }, dialogue: [{ ply: 1, quip: 'I see it.' }],
  };
  const response = await request(app).post('/api/v1/piano-games/connect-four/dialogue?user=kid').send(body);
  assert.equal(response.status, 200);
  assert.deepEqual(captured, { gameId: 'connect-four', value: { ...body, userId: 'kid' } });
  assert.equal(response.body.quip, 'Your turn.');
});

test('saves an unfinished game for resume, and says when a guest is not kept', async () => {
  const saved = [];
  const app = appFor({
    saveProgress: async (gameId, record) => { saved.push({ gameId, record }); return { applied: true, state: 'open' }; },
  });
  const ok = await request(app).post('/api/v1/piano-games/tiles-2048/progress')
    .send({ game_id: 'run-1', user_id: 'kid', moves: ['left'] });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body, { saved: true, reason: null });
  assert.equal(saved[0].gameId, 'tiles-2048');
  const guest = await request(app).post('/api/v1/piano-games/tiles-2048/progress').send({ game_id: 'g', moves: ['up'] });
  assert.equal(guest.status, 202);
  assert.deepEqual(guest.body, { saved: false, reason: 'guest' });
  const empty = await request(app).post('/api/v1/piano-games/tiles-2048/progress').send({ game_id: 'g', user_id: 'kid', moves: [] });
  assert.equal(empty.status, 400);
  const unsafe = await request(app).post('/api/v1/piano-games/tiles-2048/progress').send({ game_id: 'g', user_id: '../x', moves: ['up'] });
  assert.equal(unsafe.status, 400);
  assert.equal(saved.length, 1);
});

test('serves the resumable game in the chess shape, or none', async () => {
  const app = appFor({
    resumable: async (_gameId, userId) => ({
      window_days: 3,
      game: userId === 'kid' ? { gameId: 'run-1', pinned: false, ageMs: 5, record: { moves: ['left'] } } : null,
    }),
  });
  const mine = await request(app).get('/api/v1/piano-games/tiles-2048/users/kid/resumable');
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body, { window_days: 3, game: { game_id: 'run-1', pinned: false, age_ms: 5, record: { moves: ['left'] } } });
  const none = await request(app).get('/api/v1/piano-games/tiles-2048/users/other/resumable');
  assert.deepEqual(none.body, { window_days: 3, game: null });
});

test('a game without resume answers 501 on the resume routes', async () => {
  const unavailable = async () => { throw Object.assign(new Error('resume_unavailable'), { code: 'resume_unavailable' }); };
  const app = appFor({ saveProgress: unavailable, resumable: unavailable });
  const save = await request(app).post('/api/v1/piano-games/connect-four/progress').send({ game_id: 'g', user_id: 'kid', moves: [1] });
  assert.equal(save.status, 501);
  const read = await request(app).get('/api/v1/piano-games/connect-four/users/kid/resumable');
  assert.equal(read.status, 501);
});

test('a finished game says how many hints it took as a whole number, or not at all', async () => {
  const filed = [];
  const app = appFor({
    recordGame: async (_gameId, _userId, record) => { filed.push(record.hints); return { saved: true }; },
    archiveGame: async (_gameId, _segment, record) => { filed.push(record.hints); return true; },
  });
  const post = async (hints) => {
    const body = { moves: [1], result: 'win', ...(hints === undefined ? {} : { hints }) };
    const saved = await request(app).post('/api/v1/piano-games/checkers/games?user=kid-a').send(body);
    const archived = await request(app).post('/api/v1/piano-games/checkers/history').send({ ...body, user_id: 'kid-a' });
    assert.equal(saved.status, archived.status);
    return [saved.status, saved.body.error ?? null];
  };
  for (const bad of [-1, 1.5, '2', null, [1]]) assert.deepEqual(await post(bad), [400, 'invalid_hints']);
  for (const good of [undefined, 0, 7]) assert.deepEqual(await post(good), [201, null]);
  assert.deepEqual(filed, [undefined, undefined, 0, 0, 7, 7]);
});
