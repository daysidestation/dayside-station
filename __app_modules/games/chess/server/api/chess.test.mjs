import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import YAML from 'yaml';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import request from "../../../../../tests/_lib/memory-http/request.mjs";
import { createChessRouter } from "./chess.mjs";
import { createChessResumeService } from "../application/ChessResumeService.mjs";
import { createChessRuntime } from "../composition/runtime.mjs";

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CONFIG = {
  default_rung: 'learner',
  rungs: [
    { id: 'first-moves', label: 'First moves', skill: 0, movetime_ms: 100 },
    { id: 'learner', label: 'Learner', skill: 3, movetime_ms: 200 },
    { id: 'steady', label: 'Steady', skill: 8, movetime_ms: 300 },
  ],
};
const silentLogger = { info() {}, warn() {}, error() {}, debug() {} };

function appWith({ engine, configService, ladderService, rivalryMemory, analyst, commentaryService, boardGameDayService, logger = silentLogger }) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano-games/chess', createChessRouter({
    engine, configService, ladderService, rivalryMemory, analyst, commentaryService, boardGameDayService, logger,
  }));
  return app;
}

const ladderStub = (recordGame) => ({
  recordGame: vi.fn(recordGame || (async () => ({
    promoted: false, persisted: true, counted: true, not_counted: null,
    up_next: { level: 2, name: 'Kakuna' }, status: { wins: 3, needed: 5, at_top: false },
  }))),
});

const stubConfig = (overrides = {}) => ({
  read: async () => CONFIG,
  writeUserLayer: vi.fn(async () => {}),
  resolveRung: (config, id) => config.rungs.find((r) => r.id === id) || config.rungs[1],
  ...overrides,
});

describe('POST /api/v1/piano-games/chess/quip', () => {
  it('passes only the validated user and serializable game request to the service', async () => {
    const commentaryService = {
      react: vi.fn(async () => ({ eventId: 'g1:1:e4', quip: 'A bold first step.', source: 'ai' })),
    };
    const body = {
      gameId: 'g1', ply: 1, level: 0, playerColor: 'w',
      game: { initial_fen: START, fen: START, moves: ['e4'] },
    };
    const res = await request(appWith({ engine: {}, configService: stubConfig(), commentaryService }))
      .post('/api/v1/piano-games/chess/quip?user=learner4').send(body);
    expect(res.status).toBe(200);
    expect(res.body.quip).toBe('A bold first step.');
    expect(commentaryService.react).toHaveBeenCalledWith({ userId: 'learner4', ...body });
  });

  it('maps an invalid replay to 400', async () => {
    const invalid = Object.assign(new Error('invalid_game'), { code: 'invalid_game' });
    const commentaryService = { react: vi.fn(async () => { throw invalid; }) };
    const res = await request(appWith({ engine: {}, configService: stubConfig(), commentaryService }))
      .post('/api/v1/piano-games/chess/quip').send({ gameId: 'bad' });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/piano-games/chess/move', () => {
  it('returns the engine move for a legal position', async () => {
    const engine = { chooseMove: async () => ({ from: 'e2', to: 'e4', san: 'e4', engine: 'stockfish', thinkingMs: 12 }) };
    const res = await request(appWith({ engine, configService: stubConfig() }))
      .post('/api/v1/piano-games/chess/move').send({ fen: START, rung: 'learner', gameId: 'g1' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: 'e2', to: 'e4', san: 'e4', engine: 'stockfish' });
  });

  it('logs and returns the server-resolved ladder opponent', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ladderService = {
      rungFor: vi.fn(async () => ({
        rung: { id: 'level-0', label: 'Level 0', skill: 0, movetime_ms: 400 },
        level: 0,
        opponent: { name: 'Caterpie' },
      })),
    };
    const engine = { chooseMove: vi.fn(async () => ({ from: 'e2', to: 'e4', san: 'e4' })) };
    const app = express();
    app.use(express.json());
    app.use('/api/v1/piano-games/chess', createChessRouter({ engine, configService: stubConfig(), ladderService, logger }));
    const res = await request(app).post('/api/v1/piano-games/chess/move?user=learner4')
      .send({ fen: START, rung: 'learner', level: 0, gameId: 'g1' });
    expect(res.body.opponent).toEqual({
      source: 'ladder', level: 0, name: 'Caterpie',
      // `engine` (and its homegrown tuning) rides along so the archive can say
      // WHICH engine a level meant — the mapping changes over time and the two
      // engines' strengths are not comparable.
      rung: {
        id: 'level-0', label: 'Level 0', skill: 0, elo: null, movetime_ms: 400,
        engine: 'stockfish', depth: null, blunder_rate: null,
      },
    });
    expect(engine.chooseMove).toHaveBeenCalledWith(expect.objectContaining({ rung: expect.objectContaining({ skill: 0 }) }));
    expect(logger.info).toHaveBeenCalledWith('chess.move.requested', expect.objectContaining({
      requested: { rung: 'learner', level: 0 },
      effective: expect.objectContaining({ name: 'Caterpie', level: 0 }),
    }));
  });

  it('rejects an invalid FEN before it reaches the engine', async () => {
    const chooseMove = vi.fn();
    const res = await request(appWith({ engine: { chooseMove }, configService: stubConfig() }))
      .post('/api/v1/piano-games/chess/move').send({ fen: 'not-a-fen', rung: 'learner', gameId: 'g1' });
    expect(res.status).toBe(400);
    expect(chooseMove).not.toHaveBeenCalled();
  });

  it('reports game over as a null move rather than an error', async () => {
    const engine = { chooseMove: async () => null };
    const res = await request(appWith({ engine, configService: stubConfig() }))
      .post('/api/v1/piano-games/chess/move').send({ fen: START, rung: 'learner', gameId: 'g1' });
    expect(res.status).toBe(200);
    expect(res.body.move).toBeNull();
  });
});

describe('/api/v1/piano-games/chess/config', () => {
  it('serves the merged config', async () => {
    const res = await request(appWith({ engine: {}, configService: stubConfig() }))
      .get('/api/v1/piano-games/chess/config?user=learner4');
    expect(res.status).toBe(200);
    expect(res.body.default_rung).toBe('learner');
  });

  it('writes the user layer on PUT', async () => {
    const configService = stubConfig();
    const res = await request(appWith({ engine: {}, configService }))
      .put('/api/v1/piano-games/chess/config?user=learner4').send({ default_rung: 'steady' });
    expect(res.status).toBe(200);
    expect(configService.writeUserLayer).toHaveBeenCalledWith('learner4', { default_rung: 'steady' });
  });

  it('refuses to write without a user', async () => {
    const configService = stubConfig();
    const res = await request(appWith({ engine: {}, configService }))
      .put('/api/v1/piano-games/chess/config').send({ default_rung: 'steady' });
    expect(res.status).toBe(400);
    expect(configService.writeUserLayer).not.toHaveBeenCalled();
  });
});

describe('user id validation (path traversal)', () => {
  // `user` becomes a path segment under data/users/<user>/ — a traversal string
  // here is a read/write primitive anywhere on disk. Every route must 400 it
  // before the config service (and therefore the filesystem) is touched.
  const TRAVERSAL = '../../../../../tmp';

  it('rejects a traversal user on GET /config without reading anything', async () => {
    const configService = stubConfig({ read: vi.fn(async () => CONFIG) });
    const res = await request(appWith({ engine: {}, configService }))
      .get('/api/v1/piano-games/chess/config').query({ user: TRAVERSAL });
    expect(res.status).toBe(400);
    expect(configService.read).not.toHaveBeenCalled();
  });

  it('rejects a traversal user on PUT /config without writing anything', async () => {
    const configService = stubConfig({ read: vi.fn(async () => CONFIG) });
    const res = await request(appWith({ engine: {}, configService }))
      .put('/api/v1/piano-games/chess/config').query({ user: TRAVERSAL }).send({ default_rung: 'steady' });
    expect(res.status).toBe(400);
    expect(configService.writeUserLayer).not.toHaveBeenCalled();
    expect(configService.read).not.toHaveBeenCalled();
  });

  it('rejects a traversal user on POST /move before reading config or moving', async () => {
    const chooseMove = vi.fn();
    const configService = stubConfig({ read: vi.fn(async () => CONFIG) });
    const res = await request(appWith({ engine: { chooseMove }, configService }))
      .post('/api/v1/piano-games/chess/move').query({ user: TRAVERSAL })
      .send({ fen: START, rung: 'learner', gameId: 'g1' });
    expect(res.status).toBe(400);
    expect(configService.read).not.toHaveBeenCalled();
    expect(chooseMove).not.toHaveBeenCalled();
  });

  it('rejects a slash-bearing user even without dot-dot', async () => {
    const configService = stubConfig({ read: vi.fn(async () => CONFIG) });
    const res = await request(appWith({ engine: {}, configService }))
      .get('/api/v1/piano-games/chess/config').query({ user: 'learner4/evil' });
    expect(res.status).toBe(400);
    expect(configService.read).not.toHaveBeenCalled();
  });

  it('still serves a plain user id', async () => {
    const configService = stubConfig({ read: vi.fn(async () => CONFIG) });
    const res = await request(appWith({ engine: {}, configService }))
      .get('/api/v1/piano-games/chess/config').query({ user: 'learner4' });
    expect(res.status).toBe(200);
    expect(configService.read).toHaveBeenCalledWith('learner4');
  });
});

describe('POST /api/v1/piano-games/chess/games', () => {
  const body = {
    game_id: 'game-1', completed: true, result: 'win', moves: 24, level: 1,
    help: { hints: 0, best_moves: 0, takebacks: 0 }, opponent: { id: 'pokemon:level-2', name: 'Weedle' },
  };

  it('folds a finished game into the ladder and answers with where it left the player', async () => {
    const ladderService = ladderStub();
    const rivalryMemory = { headToHead: vi.fn(async () => ({ opponent: { id: 'pokemon:level-2', name: 'Weedle' }, win: 6, loss: 0, draw: 0 })) };
    const recordDay = vi.fn(() => ({ studyDate: '2026-08-28', completedGames: 3, counted: true }));
    const app = appWith({ engine: {}, configService: stubConfig(), ladderService, rivalryMemory, boardGameDayService: { record: recordDay } });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=learner4').send(body);
    expect(res.status).toBe(201);
    expect(ladderService.recordGame).toHaveBeenCalledWith('learner4', expect.objectContaining({ game_id: 'game-1', result: 'win' }));
    expect(rivalryMemory.headToHead).toHaveBeenCalledWith('learner4', expect.objectContaining({ game_id: 'game-1' }));
    expect(res.body).toMatchObject({
      saved: true,
      ladder: { counted: true, up_next: { name: 'Kakuna' } },
      head_to_head: { win: 6, loss: 0 },
    });
    expect(recordDay).toHaveBeenCalledWith(expect.objectContaining({
      learnerId: 'learner4', gameId: 'chess', gameSessionId: 'game-1', completed: true, result: 'win',
    }));
    expect(res.body.boardGameDay).toMatchObject({ completedGames: 3, counted: true });
  });

  it('a game the ladder already has is answered, and does not count toward another day', async () => {
    const ladderService = { ...ladderStub(), recordGame: vi.fn(async () => ({ persisted: true, repeated: true, promoted: false })) };
    const boardGameDayService = { record: vi.fn(), current: vi.fn(() => ({ studyDate: '2026-08-29', completedGames: 0 })) };
    const app = appWith({ engine: {}, configService: stubConfig(), ladderService, boardGameDayService });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=learner4').send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ saved: true, boardGameDay: { completedGames: 0, counted: false, duplicate: true } });
    expect(boardGameDayService.record).not.toHaveBeenCalled();
  });

  it('refuses without a user, so nothing is filed anonymously', async () => {
    const ladderService = ladderStub();
    const app = appWith({ engine: {}, configService: stubConfig(), ladderService });
    const res = await request(app).post('/api/v1/piano-games/chess/games').send(body);
    expect(res.status).toBe(400);
    expect(ladderService.recordGame).not.toHaveBeenCalled();
  });

  it('rejects a traversal in the user segment', async () => {
    const ladderService = ladderStub();
    const app = appWith({ engine: {}, configService: stubConfig(), ladderService });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=../../../../tmp').send(body);
    expect(res.status).toBe(400);
    expect(ladderService.recordGame).not.toHaveBeenCalled();
  });

  it('answers honestly when the ladder fails to persist, instead of claiming success', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const app = appWith({
      engine: {}, configService: stubConfig(), logger,
      ladderService: ladderStub(async () => ({ promoted: false, persisted: false, status: null })),
    });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=learner4').send(body);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.status).toBeLessThan(600);
    expect(res.body).not.toMatchObject({ saved: true });
    expect(logger.info).not.toHaveBeenCalledWith('chess.game.recorded', expect.anything());
    expect(logger.warn).toHaveBeenCalledWith('chess.game.record-failed', expect.anything());
  });

  it('still answers 201 when head-to-head memory throws, because it is cosmetic', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const app = appWith({
      engine: {}, configService: stubConfig(), logger, ladderService: ladderStub(),
      rivalryMemory: { headToHead: vi.fn(async () => { throw new Error('disk'); }) },
    });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=learner4').send(body);
    expect(res.status).toBe(201);
    expect(res.body.head_to_head).toBe(null);
    expect(logger.warn).toHaveBeenCalledWith('chess.game.head-to-head-failed', expect.objectContaining({ reason: 'disk' }));
  });

  it('is unavailable without a ladder service', async () => {
    const app = appWith({ engine: {}, configService: stubConfig() });
    const res = await request(app).post('/api/v1/piano-games/chess/games?user=learner4').send(body);
    expect(res.status).toBe(501);
  });
});

describe('POST /api/v1/piano-games/chess/analyze', () => {
  const MATED = '3r1rk1/2p5/6p1/p1p3Kq/4P3/2P2b2/PP6/RNR5 w - - 2 26';

  it('answers with the engine\'s best move, never a rung\'s', async () => {
    // The whole point of the separate endpoint: a hint must not be routed
    // through the ladder, whose lower rungs are a deliberately-weak engine.
    const engine = { chooseMove: vi.fn() };
    const analyst = {
      evaluate: vi.fn(async () => ({ cp: 35, mate: null, depth: 14, bestUci: 'e2e4', terminal: false })),
    };
    const res = await request(appWith({ engine, configService: stubConfig(), analyst }))
      .post('/api/v1/piano-games/chess/analyze').send({ fen: START });
    expect(res.status).toBe(200);
    expect(res.body.move).toEqual({ from: 'e2', to: 'e4' });
    expect(res.body.cp).toBe(35);
    // The opponent engine must not be consulted for a hint at all.
    expect(engine.chooseMove).not.toHaveBeenCalled();
  });

  it('carries a promotion through, so a hint can point at a queening move', async () => {
    const analyst = { evaluate: async () => ({ cp: 900, bestUci: 'e7e8q', terminal: false }) };
    const res = await request(appWith({ engine: {}, configService: stubConfig(), analyst }))
      .post('/api/v1/piano-games/chess/analyze').send({ fen: START });
    expect(res.body.move).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
  });

  it('treats a finished position as a null move, not an error', async () => {
    // Asking for a hint after checkmate is a thing a child can do.
    const analyst = { evaluate: async () => ({ cp: null, mate: null, bestUci: null, terminal: true }) };
    const res = await request(appWith({ engine: {}, configService: stubConfig(), analyst }))
      .post('/api/v1/piano-games/chess/analyze').send({ fen: MATED });
    expect(res.status).toBe(200);
    expect(res.body.move).toBeNull();
    expect(res.body.terminal).toBe(true);
  });

  it('rejects an invalid FEN before it reaches the engine', async () => {
    const evaluate = vi.fn();
    const res = await request(appWith({ engine: {}, configService: stubConfig(), analyst: { evaluate } }))
      .post('/api/v1/piano-games/chess/analyze').send({ fen: 'not-a-fen' });
    expect(res.status).toBe(400);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('says so plainly when no analyst is wired, rather than 500ing', async () => {
    const res = await request(appWith({ engine: {}, configService: stubConfig() }))
      .post('/api/v1/piano-games/chess/analyze').send({ fen: START });
    expect(res.status).toBe(501);
  });
});

describe('durable resume endpoints', () => {
  const memory = () => {
    const files = new Map();
    return createChessResumeService({
      readSlot: async (u) => files.get(u) ?? null,
      readSlotForUpdate: async (u) => ({ found: files.has(u), value: files.get(u) ?? null }),
      writeSlot: async (u, slot) => { files.set(u, JSON.parse(JSON.stringify(slot))); },
      readConfig: async () => ({}),
    });
  };
  const build = (resumeService, archiveStore) => {
    const app = express();
    app.use(express.json());
    app.use('/c', createChessRouter({ engine: {}, configService: stubConfig(), resumeService, archiveStore, logger: silentLogger }));
    return app;
  };
  const record = (over = {}) => ({
    game_id: 'g1', user_id: 'kid', completed: false, ended_by: 'in_progress', initial_fen: START,
    ended_at: new Date().toISOString(),
    moves: [{ ply: 1, san: 'e4', from: 'e2', to: 'e4', undone: false }], ...over,
  });

  it('POST /progress saves, GET /users/:id/resumable returns it', async () => {
    const app = build(memory());
    expect((await request(app).post('/c/progress').send(record())).status).toBe(201);
    const res = await request(app).get('/c/users/kid/resumable');
    expect(res.body.game.game_id).toBe('g1');
    expect(res.body.game.pinned).toBe(false);
  });

  it('rejects a progress save with no moves or an unsafe user', async () => {
    const app = build(memory());
    expect((await request(app).post('/c/progress').send(record({ moves: [] }))).status).toBe(400);
    expect((await request(app).post('/c/progress').send(record({ user_id: '../x' }))).status).toBe(400);
    expect((await request(app).get('/c/users/..%2Fx/resumable')).status).toBe(400);
  });

  it('a leaving archive keeps the game resumable; a finishing or restarting archive closes it', async () => {
    const archiveStore = { save: vi.fn(async () => true) };
    const app = build(memory(), archiveStore);
    await request(app).post('/c/history').send(record({ ended_by: 'left' }));
    expect((await request(app).get('/c/users/kid/resumable')).body.game.game_id).toBe('g1');
    await request(app).post('/c/history').send(record({ ended_by: 'restarted' }));
    expect((await request(app).get('/c/users/kid/resumable')).body.game).toBeNull();
  });

  it('keeps whether every reply came from the server, in the archive and in the resume copy, and refuses a marker it cannot read', async () => {
    const archiveStore = { save: vi.fn(async () => true) };
    const app = build(memory(), archiveStore);
    await request(app).post('/c/progress').send(record({ ranked: false }));
    expect((await request(app).get('/c/users/kid/resumable')).body.game.record.ranked).toBe(false);
    expect((await request(app).post('/c/history').send(record({ ended_by: 'game_over', completed: true, ranked: false }))).status).toBe(201);
    expect(archiveStore.save.mock.calls[0][0].ranked).toBe(false);
    for (const route of ['/c/history', '/c/progress']) {
      expect((await request(app).post(route).send(record({ ranked: 'false' }))).body).toEqual({ error: 'invalid_ranked' });
    }
    expect(archiveStore.save).toHaveBeenCalledTimes(1);
  });

  it('a failed archive write still files the resume copy', async () => {
    const app = build(memory(), { save: vi.fn(async () => false) });
    expect((await request(app).post('/c/history').send(record({ ended_by: 'left' }))).status).toBe(202);
    expect((await request(app).get('/c/users/kid/resumable')).body.game.game_id).toBe('g1');
  });
});

/** The routes as the station assembles them, over a player's real files in a scratch folder. */
describe("a player's chess files on disk", () => {
  let root;
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

  function station() {
    root = fs.mkdtempSync(path.join(tmpdir(), 'chess-files-'));
    const configService = {
      getDataDir: () => root, getHeadOfHousehold: () => 'player-a', getHouseholdAppConfig: () => CONFIG,
      getHouseholdPath: (rel) => path.join(root, 'household', rel),
    };
    const dataService = new DataService({ configService });
    const warnings = [];
    const logger = { ...silentLogger, warn: (event, data) => warnings.push({ event, ...data }), child: () => logger };
    const notes = [];
    const runtime = createChessRuntime({ configService, dataService, rootLogger: logger, rungLog: { note: (change) => notes.push(change) } });
    const app = express();
    app.use(express.json());
    app.use('/c', runtime.createRouter({}));
    const file = (name) => path.join(root, 'users/player-a/apps/chess', `${name}.yml`);
    return {
      app, dataService, warnings, notes, file,
      put: (name, text) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text); },
      bytes: (name) => fs.readFileSync(file(name), 'utf8'),
      load: (name) => YAML.parse(fs.readFileSync(file(name), 'utf8')),
      patch: (body) => request(app).put('/c/config?user=player-a').send(body),
      progress: (over = {}) => request(app).post('/c/progress').send({
        game_id: 'new-game', user_id: 'player-a', completed: false, ended_by: 'in_progress', initial_fen: START,
        ended_at: new Date().toISOString(), moves: [{ ply: 1, san: 'e4', from: 'e2', to: 'e4', undone: false }], ...over,
      }),
      resumable: async () => (await request(app).get('/c/users/player-a/resumable')).body.game,
    };
  }
  const openGame = (id) => ({
    state: 'open', updated_at: new Date().toISOString(),
    record: { game_id: id, user_id: 'player-a', initial_fen: START, moves: [{ ply: 1, from: 'd2', to: 'd4', undone: false }] },
  });

  it.each([
    ['config', (s) => s.patch({ seen_intro: true }), 500],
    ['ladder', (s) => request(s.app).post('/c/games?user=player-a').send({ game_id: 'g9', completed: true, result: 'win', level: 0 }), 500],
    ['resume', (s) => s.progress(), 202],
  ])('a %s file that is a link to nothing is not a missing file: the save is refused and the link stays', async (name, save, status) => {
    const s = station();
    const target = path.join(root, 'elsewhere.yml');
    fs.mkdirSync(path.dirname(s.file(name)), { recursive: true });
    fs.symlinkSync(target, s.file(name));
    const refused = await save(s);
    expect(refused.status).toBe(status);
    expect(refused.body.saved ?? false).toBe(false);
    expect(fs.lstatSync(s.file(name)).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(s.file(name))).toBe(target);
    expect(s.notes).toEqual([]);
  });

  describe('settings', () => {
    it('keeps every setting when they are saved at the same time, nested ones too', async () => {
      const s = station();
      s.put('config', YAML.stringify({ later: 'kept', feedback: { toast: true } }));
      const answers = await Promise.all([
        s.patch({ feedback: { hint_level: 'off' } }),
        s.patch({ feedback: { sound: false } }),
        s.patch({ personality: { enabled: false } }),
        s.patch({ addressing: { ladder: { unlocked_through: 2 } } }),
        s.patch({ addressing: { shuffle: 'never' } }),
      ]);
      expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
      expect(s.load('config')).toEqual({
        later: 'kept', feedback: { toast: true, hint_level: 'off', sound: false }, personality: { enabled: false },
        addressing: { ladder: { unlocked_through: 2 }, shuffle: 'never' },
      });
      // The rung was raised once, by the save that raised it.
      expect(s.notes.filter((note) => (note.from ?? 1) < note.to)).toEqual([expect.objectContaining({ ladder: 'addressing', to: 2 })]);
    });

    it('starts a file for a player who has none', async () => {
      const s = station();
      expect((await s.patch({ default_rung: 'steady' })).status).toBe(200);
      expect(s.load('config')).toEqual({ default_rung: 'steady' });
    });

    it.each([
      ['cut off', 'feedback: [unclosed\n'],
      ['empty', ''],
      ['a list', '- feedback\n'],
      ['holding a block that is not a block', 'feedback: loud\n'],
    ])('refuses to save over a file that is %s, still shows the board, and saves again once it is repaired', async (_what, damaged) => {
      const s = station();
      s.put('config', damaged);
      const refused = await s.patch({ seen_intro: true });
      expect([refused.status, refused.body]).toEqual([500, { error: 'save_failed' }]);
      expect(s.bytes('config')).toBe(damaged);
      expect(s.warnings).toEqual([expect.objectContaining({ event: 'chess.config.save-failed', userId: 'player-a' })]);
      const shown = await request(s.app).get('/c/config?user=player-a');
      expect([shown.status, shown.body.default_rung]).toEqual([200, 'learner']);
      s.put('config', 'default_rung: steady\n');
      expect((await s.patch({ seen_intro: true })).status).toBe(200);
      expect(s.load('config')).toEqual({ default_rung: 'steady', seen_intro: true });
    });

    it('answers a failed write as a failure, and the next save goes through', async () => {
      const s = station();
      s.put('config', 'default_rung: steady\n');
      vi.spyOn(s.dataService.user, 'write').mockReturnValueOnce(false);
      const failed = await s.patch({ seen_intro: true });
      expect([failed.status, failed.body]).toEqual([500, { error: 'save_failed' }]);
      expect(s.load('config')).toEqual({ default_rung: 'steady' });
      expect((await s.patch({ seen_intro: true })).status).toBe(200);
      expect(s.load('config')).toEqual({ default_rung: 'steady', seen_intro: true });
    });
  });

  describe('the ladder', () => {
    const finish = (s, over = {}) => request(s.app).post('/c/games?user=player-a').send({
      game_id: 'g9', completed: true, result: 'win', level: 4, moves: 20, help: { hints: 0, best_moves: 0, takebacks: 0 }, ...over,
    });
    const climbed = {
      unlocked_through: 4, applied_game_ids: ['g0', 'g1'],
      results: [{ level: 4, result: 'win', counted: true, at: '2026-11-03T18:00:00.000Z', game_id: 'g1', tag: 'kept' }],
    };

    it('adds a result to the ones on file and keeps fields it does not know', async () => {
      const s = station();
      s.put('ladder', YAML.stringify(climbed));
      const res = await finish(s);
      expect([res.status, res.body.saved, res.body.ladder.status.wins]).toEqual([201, true, 2]);
      const ladder = s.load('ladder');
      expect(ladder).toMatchObject({ unlocked_through: 4, applied_game_ids: ['g0', 'g1'] });
      expect(ladder.results).toEqual([climbed.results[0], expect.objectContaining({ game_id: 'g9', result: 'win', counted: true })]);
    });

    it('notes the level the save started from, even when the file cannot be read again at the write', async () => {
      const s = station();
      s.put('ladder', YAML.stringify(climbed));
      vi.spyOn(s.dataService.user, 'read').mockReturnValue(null);
      expect((await finish(s)).status).toBe(201);
      expect(s.notes).toEqual([expect.objectContaining({ ladder: 'match', from: 4, to: 4 })]);
    });

    it('starts a ladder for a player who has none', async () => {
      const s = station();
      expect((await finish(s, { level: 0 })).status).toBe(201);
      expect(s.load('ladder')).toMatchObject({ unlocked_through: 0, results: [{ game_id: 'g9', counted: true }] });
    });

    it.each([
      ['cut off', 'unlocked_through: 4\nresults: [unclosed\n'],
      ['empty', ''],
      ['a list', '- level: 4\n'],
      ['without the level reached', 'results: []\n'],
      ['holding its results as text', 'unlocked_through: 4\nresults: many\n'],
      ['holding a result that is cut short', 'unlocked_through: 4\nresults:\n  - \n'],
    ])('never counts a game over a file that is %s, and counts it once it is repaired', async (_what, damaged) => {
      const s = station();
      s.put('ladder', damaged);
      const refused = await finish(s);
      expect([refused.status, refused.body]).toEqual([500, { error: 'save_failed' }]);
      expect(s.bytes('ladder')).toBe(damaged);
      expect(s.notes).toEqual([]);
      expect(s.warnings).toContainEqual(expect.objectContaining({ event: 'chess.ladder.unusable', userId: 'player-a', gameId: 'g9' }));
      expect((await request(s.app).get('/c/ladder?user=player-a')).status).toBe(200);
      s.put('ladder', YAML.stringify(climbed));
      const again = await finish(s);
      expect([again.status, again.body.ladder.repeated, again.body.ladder.status.wins]).toEqual([201, undefined, 2]);
      expect(s.load('ladder').results.map((entry) => entry.game_id)).toEqual(['g1', 'g9']);
    });
  });

  describe('the unfinished game', () => {
    it('adds a game beside the ones on file and keeps fields it does not know', async () => {
      const s = station();
      s.put('resume', YAML.stringify({ version: 1, pinned: null, note: 'kept', games: { earlier: { ...openGame('earlier'), tag: 'kept' } } }));
      expect((await s.progress()).body).toEqual({ saved: true, reason: null });
      const slot = s.load('resume');
      expect(slot.note).toBe('kept');
      expect(slot.games.earlier).toMatchObject({ state: 'open', tag: 'kept' });
      expect(slot.games['new-game'].state).toBe('open');
    });

    it.each([
      ['cut off', 'version: 1\ngames:\n  earlier: [unclosed\n'],
      ['empty', ''],
      ['a list', '- earlier\n'],
      ['without its games', 'version: 1\npinned: earlier\n'],
      ['holding its games as a list', 'version: 1\ngames:\n  - earlier\n'],
      ['holding a game that is cut short', 'version: 1\ngames:\n  earlier:\n'],
      ['of a version it does not know', 'version: 2\ngames: {}\n'],
    ])('never puts a new game over a file that is %s, and picks up once it is repaired', async (_what, damaged) => {
      const s = station();
      s.put('resume', damaged);
      const refused = await s.progress();
      expect([refused.status, refused.body]).toEqual([202, { saved: false }]);
      expect(s.bytes('resume')).toBe(damaged);
      expect(s.warnings).toEqual([expect.objectContaining({ event: 'chess.resume.record-failed', gameId: 'new-game' })]);
      expect((await request(s.app).get('/c/users/player-a/resumable')).status).toBe(200);
      s.put('resume', YAML.stringify({ version: 1, pinned: null, games: { earlier: openGame('earlier') } }));
      expect((await s.resumable()).game_id).toBe('earlier');
      expect((await s.progress()).status).toBe(201);
      expect(Object.keys(s.load('resume').games).sort()).toEqual(['earlier', 'new-game']);
    });

    it('a game is archived even when the file of unfinished games is damaged', async () => {
      const s = station();
      s.put('resume', 'games: [unclosed\n');
      const res = await request(s.app).post('/c/history').send({
        game_id: 'g1', user_id: 'player-a', played_on: '2026-11-04', completed: false, ended_by: 'left',
        moves: [{ ply: 1, san: 'e4', from: 'e2', to: 'e4' }],
      });
      expect([res.status, res.body]).toEqual([201, { archived: true }]);
      expect(s.bytes('resume')).toBe('games: [unclosed\n');
    });

    it('does not answer a failed write as saved, and the next move saves the game', async () => {
      const s = station();
      vi.spyOn(s.dataService.user, 'write').mockReturnValueOnce(false);
      const failed = await s.progress();
      expect([failed.status, failed.body]).toEqual([202, { saved: false }]);
      expect(await s.resumable()).toBeNull();
      expect((await s.progress()).status).toBe(201);
      expect((await s.resumable()).game_id).toBe('new-game');
    });
  });
});
