import { describe, expect, it } from 'vitest';
import { createChessLadderService } from "./ChessLadderService.mjs";
import { DEFAULT_ROSTER, LADDER_SIZE, TOP_LEVEL } from "../../portable/ladder.mjs";

/** A service over an in-memory store, so the writes are observable. */
function makeService({ config = {}, progress = {}, writable = true, now = undefined } = {}) {
  const store = { ...progress };
  const service = createChessLadderService({
    readConfig: async () => config,
    readProgress: async (userId) => store[userId] ?? null,
    readProgressForUpdate: async (userId) => ({ found: userId in store, value: store[userId] ?? null }),
    writeProgress: async (userId, value) => {
      if (!writable) return false;
      store[userId] = value;
      return true;
    },
    ...(now ? { now } : {}),
  });
  return { service, store };
}

const win = (level, help = { hints: 0, best_moves: 0 }) => ({ completed: true, result: 'win', level, help });

describe('no skipping ahead', () => {
  it('clamps a requested level to what the player has unlocked', async () => {
    // This is the ONLY place the rule is enforced. Everything else about it is
    // presentation, and presentation can be bypassed with a crafted request —
    // which is exactly what this asserts cannot work.
    const { service } = makeService({ progress: { "test-user": { unlocked_through: 2, results: [] } } });
    expect((await service.rungFor('test-user', 20)).level).toBe(2);
    // The rung handed back must be the CLAMPED level's, not the requested one's.
    // Asserted by identity rather than by `skill`: which engine settings a level
    // carries is the ladder table's business (and level 2 is no longer
    // Stockfish at all), while what this test guards is the clamp.
    expect((await service.rungFor('test-user', 20)).rung.id).toBe('level-2');
    expect((await service.rungFor('test-user', 1)).level, 'a beaten character may be replayed').toBe(1);
    expect((await service.rungFor('test-user', -5)).level).toBe(0);
  });

  it('holds a guest to the bottom of the roster', async () => {
    const { service } = makeService();
    expect((await service.rungFor(null, 15)).level).toBe(0);
  });

  it('defaults to the current opponent when no level is asked for', async () => {
    const { service } = makeService({ progress: { "test-user": { unlocked_through: 4, results: [] } } });
    expect((await service.rungFor('test-user', undefined)).level).toBe(4);
  });
});

describe('recording a game', () => {
  it('promotes on the fifth clean win and says who is next', async () => {
    const { service, store } = makeService({ progress: { "test-user": { unlocked_through: 0, results: [] } } });
    let last;
    for (let i = 0; i < 5; i += 1) last = await service.recordGame('test-user', win(0));
    expect(last.promoted).toBe(true);
    expect(last.to).toBe(1);
    expect(last.next_opponent.name).toBeTruthy();
    expect(store['test-user'].unlocked_through, 'the climb is persisted, not just reported').toBe(1);
  });

  it('does not promote on wins that leant on the engine', async () => {
    const { service } = makeService({ progress: { "test-user": { unlocked_through: 0, results: [] } } });
    let last;
    for (let i = 0; i < 7; i += 1) {
      last = await service.recordGame('test-user', win(0, { hints: 0, best_moves: 3 }));
    }
    expect(last.promoted).toBe(false);
    expect(last.status.wins).toBe(0);
  });

  it('a game it already has is not counted again, however often it is sent', async () => {
    const { service, store } = makeService({ progress: { "test-user": { unlocked_through: 0, results: [] } } });
    const sent = (id) => service.recordGame('test-user', { ...win(0), game_id: id });
    for (const id of ['g1', 'g2', 'g3', 'g4']) await sent(id);
    const before = structuredClone(store['test-user']);
    for (const id of ['g4', 'g1', 'g4']) {
      expect(await sent(id)).toMatchObject({ persisted: true, repeated: true, promoted: false, counted: true, not_counted: null, status: { wins: 4 } });
    }
    expect(store['test-user']).toEqual(before);
    expect(await sent('g5')).toMatchObject({ promoted: true, to: 1 });
    expect(await sent('g5')).toMatchObject({ repeated: true, promoted: false, from: 1, to: 1 });
    expect(store['test-user'].results.map((entry) => entry.game_id)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
  });

  it('without an id every record is a game of its own, and stored as before', async () => {
    const { service, store } = makeService({ progress: { "test-user": { unlocked_through: 0, results: [] } }, now: () => new Date('2026-11-04T18:00:00Z') });
    for (const id of [undefined, null, '']) await service.recordGame('test-user', { ...win(0), game_id: id });
    expect(store['test-user'].results).toEqual(Array(3).fill({ level: 0, result: 'win', counted: true, at: '2026-11-04T18:00:00.000Z' }));
  });

  it('keeps what it does not know on the file and on each result, through a promotion and the trim', async () => {
    const results = Array.from({ length: LADDER_SIZE }, (_, n) => ({ level: 0, result: 'loss', counted: true, at: null, game_id: `g${n}`, tag: `t${n}` }));
    const ids = results.map((entry) => entry.game_id);
    const { service, store } = makeService({
      config: { ladder: { promotion: { window: 1, wins_required: 1 } } },
      progress: { 'test-user': { unlocked_through: 0, applied_game_ids: ids, results } },
    });
    expect(await service.recordGame('test-user', { ...win(0), game_id: 'new' })).toMatchObject({ persisted: true, promoted: true });
    const kept = store['test-user'];
    expect(kept).toMatchObject({ unlocked_through: 1, applied_game_ids: ids });
    expect(kept.results).toHaveLength(LADDER_SIZE);
    expect(kept.results.slice(0, -1)).toEqual(results.slice(1));
    expect(kept.results.at(-1)).toMatchObject({ game_id: 'new', result: 'win' });
  });

  it('results that arrive together are all kept', async () => {
    let stored = null;
    const slow = () => new Promise((resolve) => { setTimeout(resolve, 2); });
    const service = createChessLadderService({
      readConfig: async () => ({}), readProgress: async () => stored,
      readProgressForUpdate: async () => { const got = stored; await slow(); return { found: got !== null, value: got }; },
      writeProgress: async (_user, next) => { await slow(); stored = next; return true; },
    });
    await Promise.all(['g1', 'g2', 'g1'].map((id) => service.recordGame('test-user', { ...win(0), game_id: id })));
    expect(stored.results.map((entry) => entry.game_id)).toEqual(['g1', 'g2']);
  });

  it('a failed write is not a recorded game: it counts when it is sent again', async () => {
    let up = false;
    let stored = null;
    const service = createChessLadderService({
      readConfig: async () => ({}), readProgress: async () => stored, readProgressForUpdate: async () => ({ found: stored !== null, value: stored }),
      writeProgress: async (_user, next) => { if (up) stored = next; return up; },
    });
    expect((await service.recordGame('test-user', { ...win(0), game_id: 'g1' })).persisted).toBe(false);
    up = true;
    expect(await service.recordGame('test-user', { ...win(0), game_id: 'g1' })).toMatchObject({ persisted: true, counted: true, status: { wins: 1 } });
  });

  it('never writes for a guest, and never claims it did', async () => {
    const { service, store } = makeService();
    const result = await service.recordGame(null, win(0));
    expect(result).toEqual({ promoted: false, persisted: false, status: null });
    expect(Object.keys(store)).toHaveLength(0);
  });

  it('reports a failed write rather than a promotion that did not stick', async () => {
    // A promotion announced on screen and then lost on the next load is worse
    // than one that never happened.
    const { service } = makeService({ progress: { "test-user": { unlocked_through: 0, results: [] } }, writable: false });
    const result = await service.recordGame('test-user', win(0));
    expect(result.persisted).toBe(false);
    expect(result.promoted).toBe(false);
  });
});

describe('reading the ladder', () => {
  it('offers only what has been unlocked', async () => {
    const { service } = makeService({ progress: { "test-user": { unlocked_through: 3, results: [] } } });
    const view = await service.read('test-user');
    expect(view.available).toHaveLength(4);
    expect(view.current.level).toBe(3);
    expect(view.roster).toHaveLength(21);
    expect(view.persisted).toBe(true);
  });

  it('tells a guest that nothing is being kept', async () => {
    const view = await makeService().service.read(null);
    expect(view.persisted).toBe(false);
    expect(view.unlocked_through).toBe(0);
    expect(view.available).toHaveLength(1);
  });

  it('carries the roster override through, artwork and all', async () => {
    const { service } = makeService({
      config: { ladder: { roster: [{ name: 'Magikarp', art: '/magikarp.png', theme: '#123456' }] } },
    });
    const view = await service.read(null);
    expect(view.current.name).toBe('Magikarp');
    expect(view.current.art).toBe('/magikarp.png');
    expect(view.current.theme).toBe('#123456');
  });
});

describe('what the result card is told', () => {
  it('says whether the game counted, which rule decided it, and who is next', async () => {
    const { service } = makeService({ progress: { kid: { unlocked_through: 1, results: [] } } });
    const clean = await service.recordGame('kid', win(1, { hints: 0, best_moves: 0, takebacks: 0 }));
    expect(clean).toMatchObject({ counted: true, not_counted: null, up_next: { level: 2, name: DEFAULT_ROSTER[2].name } });
    const heavy = await service.recordGame('kid', win(1, { hints: 11, best_moves: 14, takebacks: 1 }));
    expect(heavy).toMatchObject({ counted: false, not_counted: { reason: 'best_moves', used: 14, allowed: 0 } });
  });

  it('has nobody up next at the top of the ladder', async () => {
    const { service } = makeService({ progress: { kid: { unlocked_through: TOP_LEVEL, results: [] } } });
    expect((await service.recordGame('kid', win(TOP_LEVEL))).up_next).toBe(null);
  });

  it('stamps each result with when it was filed, unless the record says when it ended', async () => {
    const { service, store } = makeService({ now: () => new Date('2026-09-15T20:22:02.154Z') });
    await service.recordGame('kid', win(0));
    expect(store.kid.results.at(-1).at).toBe('2026-09-15T20:22:02.154Z');
    await service.recordGame('kid', { ...win(0), ended_at: '2026-09-15T20:00:00.000Z' });
    expect(store.kid.results.at(-1).at).toBe('2026-09-15T20:00:00.000Z');
  });
});
