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
  return {
    rows,
    create: async (r) => { rows.set(r.run.id, structuredClone(r)); return `${r.run.id}.yml`; },
    update: async (r) => { rows.set(r.run.id, structuredClone(r)); },
    findById: async (id) => structuredClone(rows.get(id) ?? null),
    findByDate: async (date) => [...rows.values()].filter((r) => r.run.started_at.startsWith(date)).map((r) => structuredClone(r)),
    findAll: async () => [...rows.values()].map((r) => structuredClone(r)),
  };
};
const service = (fitnessConfig = {}, logger = { info: vi.fn(), warn: vi.fn() }) => {
  const datastore = memory();
  return { datastore, logger, svc: new ReflexBallRunService({ datastore, loadConfig: () => ({ reflex_ball: fitnessConfig }), logger }) };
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

  it('the board: the player\'s best and today\'s top runs, unverified runs hidden', async () => {
    const { svc } = service({ anti_cheat: { mode: 'mark' }, board_size: 2 });
    const yesterday = T0 - 86_400_000;
    await svc.save(honest('rb-old', 'player-a', 30, yesterday), 'home');
    await svc.save(honest('rb-a', 'player-a', 18), 'home');
    await svc.save(honest('rb-b', 'player-b', 25, T0 + 60_000), 'home');
    await svc.save(honest('rb-c', 'player-b', 5, T0 + 120_000), 'home');
    await svc.save(pendulum('rb-cheat', 'player-a', 40, T0 + 180_000), 'home');
    const board = await svc.board({ userId: 'player-a', since: new Date(T0 - 3_600_000).toISOString() }, 'home');
    expect(board.best).toMatchObject({ run_id: 'rb-old', streak: 30 });
    expect(board.today.map((row) => [row.run_id, row.user_id, row.streak])).toEqual([['rb-b', 'player-b', 25], ['rb-a', 'player-a', 18]]);
    expect(board.todayBest).toMatchObject({ run_id: 'rb-a', streak: 18 });
  });

  it('review lists unverified runs with their reasons; a parent verifies one and it counts', async () => {
    const { svc, logger } = service({ anti_cheat: { mode: 'mark' } });
    await svc.save(pendulum('rb-cheat', 'player-a', 40), 'home');
    const review = await svc.review('home');
    expect(review).toHaveLength(1);
    expect(review[0]).toMatchObject({ run_id: 'rb-cheat', user_id: 'player-a', streak: 40, flags: ['rhythm', 'force'] });
    expect(review[0].reasons[0]).toMatch(/rhythm too regular/);
    const verified = await svc.verify('rb-cheat', 'parent-a', 'home');
    expect(verified.verification).toMatchObject({ status: 'verified', verified_by: 'parent-a' });
    expect(await svc.review('home')).toEqual([]);
    expect((await svc.board({ userId: 'player-a' }, 'home')).best).toMatchObject({ run_id: 'rb-cheat', streak: 40 });
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.run.verified', expect.objectContaining({ runId: 'rb-cheat', verifiedBy: 'parent-a' }));
    await expect(svc.verify('missing', 'parent-a', 'home')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
