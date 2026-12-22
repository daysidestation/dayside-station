import { describe, expect, it, vi } from 'vitest';
import { ReflexBallRunService } from './ReflexBallRunService.mjs';
import { buildRunRecord, resolveReflexBallConfig } from '../../../shared/reflexBall.mjs';

const T0 = Date.parse('2026-12-17T18:00:00.000Z');
const config = resolveReflexBallConfig({});
// A run built by the engine's own record builder: gaps and forces from the spec and sensor captures.
function runOf({ gaps, forces, start = T0 }) {
  let at = start;
  const punches = forces.map((force, i) => {
    const gapMs = i === 0 ? null : gaps[(i - 1) % gaps.length];
    if (i > 0) at += gapMs;
    return { at, mono: null, gapMs, force, counter: (i + 7) % 256, missed: 0, seq: i + 1 };
  });
  return { startedAt: start, lastAt: at, endedAt: at + 1000, streak: punches.length, inferred: 0, punches, peakForce: Math.max(...forces), endReason: 'fumble', endDetail: null };
}
const HONEST = [450, 140, 220, 500, 180, 310, 160, 420, 260, 140, 380, 200, 470, 150, 330, 240, 190, 410, 280];
const REAL = [524, 352, 279, 327, 603, 394, 293, 293, 297, 404, 346, 385];
const honest = (id, user, n = 20, start = T0) => buildRunRecord({ id, run: runOf({ gaps: HONEST, forces: Array.from({ length: n }, (_, i) => Math.max(300, REAL[i % REAL.length])), start }), riderId: user, config });
const pendulum = (id, user, n = 20, start = T0) => buildRunRecord({ id, run: runOf({ gaps: [598, 602], forces: Array.from({ length: n }, (_, i) => Math.round(600 * 0.97 ** i)), start }), riderId: user, config });

const memory = () => {
  const rows = new Map();
  let index = null;
  const calls = { findAll: 0, readDate: [] };
  return {
    rows, calls,
    get index() { return index; },
    readIndex: async () => structuredClone(index),
    writeIndex: async (next) => { index = structuredClone(next); },
    create: async (r) => { rows.set(r.run.id, structuredClone(r)); return `${r.run.id}.yml`; },
    update: async (r) => { rows.set(r.run.id, structuredClone(r)); },
    findById: async (id) => structuredClone(rows.get(id) ?? null),
    readDate: async (date) => {
      calls.readDate.push(date);
      return { runs: [...rows.values()].filter((r) => r.run.started_at.startsWith(date)).map((r) => structuredClone(r)), unread: [] };
    },
    findAll: async () => (calls.findAll += 1) && [...rows.values()].map((r) => structuredClone(r)),
  };
};
const service = (fitnessConfig = {}, logger = { info: vi.fn(), warn: vi.fn() }) => {
  const datastore = memory();
  const cfg = { current: fitnessConfig };
  const clock = { now: () => T0 + 3_600_000 };
  return { datastore, logger, cfg, svc: new ReflexBallRunService({ datastore, loadConfig: () => ({ reflex_ball: cfg.current }), logger, clock }) };
};

describe('ReflexBallRunService', () => {
  it('saves a run, recomputing the verdict from its punches with the server config', async () => {
    const { svc, datastore, logger } = service({ anti_cheat: { mode: 'mark' } });
    const forged = pendulum('rb-p', 'player-a');
    forged.verification = { status: 'counted', suspect: false }; // what a tampered browser might claim
    const result = await svc.save(forged, 'home');
    expect(result.created).toBe(true);
    expect(datastore.rows.get('rb-p').verification).toMatchObject({ status: 'unverified', suspect: true, flags: ['rhythm', 'force'], mode: 'mark' });
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.run.saved', expect.objectContaining({ runId: 'rb-p', userId: 'player-a', streak: 20, status: 'unverified', suspect: true }));
  });

  it('record-only (the default) computes and saves the verdict but marks nothing', async () => {
    const { svc, datastore } = service();
    await svc.save(pendulum('rb-p', 'player-a'), 'home');
    expect(datastore.rows.get('rb-p').verification).toMatchObject({ mode: 'record-only', suspect: true, status: 'counted' });
  });

  it('is idempotent by run id and rejects invalid records and guests', async () => {
    const { svc } = service();
    expect((await svc.save(honest('rb-1', 'player-a'), 'home')).created).toBe(true);
    expect((await svc.save(honest('rb-1', 'player-a'), 'home')).created).toBe(false);
    await expect(svc.save({ ...honest('rb-2', 'player-a'), schema: 'x' }, 'home')).rejects.toMatchObject({ code: 'INVALID_RUN' });
    await expect(svc.save(honest('rb-3', 'guest'), 'home')).rejects.toMatchObject({ code: 'INVALID_RUN' });
  });

  it('the board: the player\'s best and everyone\'s best this week, unverified runs hidden', async () => {
    const { svc } = service({ anti_cheat: { mode: 'mark' }, board_size: 2 });
    const yesterday = T0 - 86_400_000;
    await svc.save(honest('rb-old', 'player-a', 30, yesterday), 'home');
    await svc.save(honest('rb-a', 'player-a', 18), 'home');
    await svc.save(honest('rb-b', 'player-b', 25, T0 + 60_000), 'home');
    await svc.save(honest('rb-c', 'player-b', 5, T0 + 120_000), 'home');
    await svc.save(pendulum('rb-cheat', 'player-a', 40, T0 + 180_000), 'home');
    const board = await svc.board({ userId: 'player-a', since: new Date(T0 - 3_600_000).toISOString() }, 'home');
    expect(board.best).toMatchObject({ run_id: 'rb-old', streak: 30 });
    expect(board.week.map((row) => [row.run_id, row.user_id, row.streak])).toEqual([['rb-b', 'player-b', 25], ['rb-a', 'player-a', 18]]);
    expect(board.weekBest).toMatchObject({ run_id: 'rb-a', streak: 18 });
  });

  it('periodBests: one row a player inside the window, the earlier of equal streaks first, a void run gone', async () => {
    const { svc, datastore } = service();
    const DAY = 86_400_000;
    await svc.save(honest('rb-before', 'player-a', 40, T0 - 3 * DAY - 1), 'home');
    await svc.save(honest('rb-b', 'player-b', 20, T0 - DAY), 'home');
    await svc.save(honest('rb-a1', 'player-a', 12, T0 - 3 * DAY), 'home');
    await svc.save(honest('rb-a2', 'player-a', 20, T0 - 2 * DAY), 'home');
    await svc.save(honest('rb-c', 'player-c', 30, T0), 'home');
    const week = { fromMs: T0 - 3 * DAY, toMs: T0 };
    expect((await svc.periodBests(week, 'home')).map((r) => [r.run_id, r.streak])).toEqual([['rb-a2', 20], ['rb-b', 20]]);
    expect((await svc.periodRuns(week, 'home')).map((r) => r.run_id)).toEqual(['rb-a2', 'rb-b', 'rb-a1']);
    // A record cut off before its player or streak is no run, and says so.
    datastore.rows.set('rb-cut', { run: { id: 'rb-cut', started_at: new Date(T0 - DAY).toISOString() } });
    expect(await svc.readPeriod(week, 'home')).toMatchObject({ runs: [{ run_id: 'rb-a2' }, { run_id: 'rb-b' }, { run_id: 'rb-a1' }], unread: ['rb-cut'] });
    await svc.void('rb-a2', 'parent-a', 'home');
    expect((await svc.periodBests(week, 'home')).map((r) => r.run_id)).toEqual(['rb-b', 'rb-a1']);
  });

  it('tells the economy when a new run, a verify or a void may move the week, and a failing listener never fails the save', async () => {
    const { svc } = service();
    const told = [];
    svc.onEvidenceChanged = (source) => { told.push(source); throw new Error('listener down'); };
    await svc.save(honest('rb-1', 'player-a'), 'home');
    await svc.save(honest('rb-1', 'player-a'), 'home'); // a repeat changes nothing
    await svc.void('rb-1', 'parent-a', 'home');
    expect(told).toEqual(['fitness.reflex-ball-run', 'fitness.reflex-ball-run']);
  });

  it('review lists unverified runs with their reasons; a parent verifies one and it counts', async () => {
    const { svc, logger } = service({ anti_cheat: { mode: 'mark' } });
    await svc.save(pendulum('rb-cheat', 'player-a', 40), 'home');
    const review = (await svc.review('home')).runs;
    expect(review).toHaveLength(1);
    expect(review[0]).toMatchObject({ run_id: 'rb-cheat', user_id: 'player-a', streak: 40, flags: ['rhythm', 'force'] });
    expect(review[0].reasons[0]).toMatch(/rhythm too regular/);
    const verified = await svc.verify('rb-cheat', 'parent-a', 'home');
    expect(verified.verification).toMatchObject({ status: 'verified', verified_by: 'parent-a' });
    expect((await svc.review('home')).runs).toEqual([]);
    expect((await svc.board({ userId: 'player-a' }, 'home')).best).toMatchObject({ run_id: 'rb-cheat', streak: 40 });
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.run.verified', expect.objectContaining({ runId: 'rb-cheat', verifiedBy: 'parent-a' }));
    await expect(svc.verify('missing', 'parent-a', 'home')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('the board reads the best index and the week\'s folders only, never every run file', async () => {
    const { svc, datastore } = service();
    await svc.save(honest('rb-old', 'player-a', 30, T0 - 5 * 86_400_000), 'home');
    await svc.save(honest('rb-a', 'player-a', 18), 'home');
    datastore.calls.findAll = 0;
    datastore.calls.readDate = [];
    const board = await svc.board({ userId: 'player-a', since: new Date(T0 - 3_600_000).toISOString() }, 'home');
    expect(board.best).toMatchObject({ run_id: 'rb-old', streak: 30 });
    expect(board.week.map((r) => r.run_id)).toEqual(['rb-a']);
    expect(datastore.calls.findAll).toBe(0);
    expect(datastore.calls.readDate).toEqual(['2026-12-17']);
    expect(datastore.index.players['player-a'].map((r) => r.run_id)).toEqual(['rb-old', 'rb-a']);
  });

  it('builds the index once from the stored runs when it is missing', async () => {
    const { svc, datastore, logger } = service();
    datastore.rows.set('rb-x', honest('rb-x', 'player-b', 12));
    expect((await svc.board({ userId: 'player-b' }, 'home')).best).toMatchObject({ run_id: 'rb-x' });
    expect((await svc.board({ userId: 'player-b' }, 'home')).best).toMatchObject({ run_id: 'rb-x' });
    expect(datastore.calls.findAll).toBe(1);
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.index.rebuilt', expect.objectContaining({ runs: 1 }));
  });

  it('profiling runs saved under record-only leave the board once the mode is mark, until a parent verifies them', async () => {
    const { svc, cfg } = service();
    await svc.save(honest('rb-a', 'player-a', 18), 'home');
    await svc.save(pendulum('rb-cheat', 'player-a', 40, T0 + 60_000), 'home');
    const since = new Date(T0 - 3_600_000).toISOString();
    expect((await svc.board({ userId: 'player-a', since }, 'home')).best).toMatchObject({ run_id: 'rb-cheat' });
    cfg.current = { anti_cheat: { mode: 'mark' } };
    const marked = await svc.board({ userId: 'player-a', since }, 'home');
    expect(marked.best).toMatchObject({ run_id: 'rb-a' });
    expect(marked.week.map((r) => r.run_id)).toEqual(['rb-a']);
    expect((await svc.review('home')).runs.map((r) => r.run_id)).toEqual(['rb-cheat']);
    expect(await svc.isVisible(await svc.get('rb-cheat', 'home'), 'home')).toBe(false);
    await svc.verify('rb-cheat', 'parent-a', 'home');
    expect((await svc.board({ userId: 'player-a', since }, 'home')).best).toMatchObject({ run_id: 'rb-cheat' });
  });

  it('a parent can void any run: it leaves every board and the best falls back', async () => {
    const { svc, logger } = service();
    await svc.save(honest('rb-a', 'player-a', 18), 'home');
    await svc.save(honest('rb-b', 'player-a', 25, T0 + 60_000), 'home');
    const since = new Date(T0 - 3_600_000).toISOString();
    expect((await svc.review('home')).bests.map((r) => r.run_id)).toEqual(['rb-b']);
    const voided = await svc.void('rb-b', 'parent-a', 'home');
    expect(voided.verification).toMatchObject({ status: 'void', voided_by: 'parent-a', previous_status: 'counted' });
    const board = await svc.board({ userId: 'player-a', since }, 'home');
    expect(board.best).toMatchObject({ run_id: 'rb-a' });
    expect(board.week.map((r) => r.run_id)).toEqual(['rb-a']);
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.run.voided', expect.objectContaining({ runId: 'rb-b', voidedBy: 'parent-a' }));
    await expect(svc.void('nope', 'parent-a', 'home')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stores the server\'s own stats, never the client\'s', async () => {
    const { svc, datastore } = service();
    const record = honest('rb-a', 'player-a', 18);
    record.run.stats = { ...record.run.stats, peak_force: 9999, interval_cv: 0.9 };
    await svc.save(record, 'home');
    expect(datastore.rows.get('rb-a').run.stats.peak_force).toBe(603);
    expect(datastore.rows.get('rb-a').run.stats.interval_cv).not.toBe(0.9);
  });
});
