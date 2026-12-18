import {
  computeRunStats, hrFromRecord, isRunVisible, judgeRun, resolveReflexBallConfig, runFromRecord, validateRunRecord,
} from '../../../shared/reflexBall.mjs';

const coded = (message, code) => Object.assign(new Error(message), { code });
const byStreak = (a, b) => (b.run.streak - a.run.streak) || (Date.parse(a.run.started_at) - Date.parse(b.run.started_at));
const row = (record) => ({
  run_id: record.run.id, user_id: record.rider.user_id, streak: record.run.streak,
  started_at: record.run.started_at, end_reason: record.run.end_reason, peak_force: record.run.stats?.peak_force ?? null,
});

/**
 * Reflex Ball runs: save (the verdict recomputed here from the run's own
 * punches, with the household's config), the board (best and today's top
 * runs), and the parent review of unverified runs. Unverified runs are kept
 * with their reasons and hidden from every board and history view.
 */
export class ReflexBallRunService {
  constructor({ datastore, loadConfig = () => null, logger = console } = {}) {
    if (!datastore) throw new Error('ReflexBallRunService requires datastore');
    this.datastore = datastore;
    this.loadConfig = loadConfig;
    this.logger = logger;
  }

  config(householdId) { return resolveReflexBallConfig(this.loadConfig(householdId)?.reflex_ball); }

  async save(record, householdId) {
    if (!validateRunRecord(record)) throw coded('invalid Reflex Ball run', 'INVALID_RUN');
    const existing = await this.datastore.findById(record.run.id, householdId);
    if (existing) {
      if (existing.rider?.user_id !== record.rider.user_id || existing.run.started_at !== record.run.started_at) throw coded('run id already exists with different content', 'RUN_CONFLICT');
      return { created: false, record: existing };
    }
    const config = this.config(householdId);
    const stats = computeRunStats(runFromRecord(record));
    const verification = judgeRun(stats, hrFromRecord(record), config.anti_cheat);
    const stored = { ...record, verification };
    const file = await this.datastore.create(stored, householdId);
    const claimed = record.verification?.status ?? null;
    const log = { runId: record.run.id, userId: record.rider.user_id, streak: record.run.streak, endReason: record.run.end_reason,
      status: verification.status, suspect: verification.suspect, flags: verification.flags, mode: verification.mode,
      intervalCv: stats.intervalCv, forceResidualCv: stats.forceResidualCv, hrRise: verification.signals?.hr?.value ?? null };
    this.logger.info?.('fitness.reflex_ball.run.saved', log);
    if (claimed && claimed !== verification.status) this.logger.warn?.('fitness.reflex_ball.run.verdict_differs', { runId: record.run.id, claimed, status: verification.status });
    return { created: true, record: stored, file };
  }

  get(runId, householdId) { return this.datastore.findById(runId, householdId); }
  listByDate(date, householdId) { return this.datastore.findByDate(date, householdId); }

  /** The player's best ever, and the top runs since `since` (everyone), visible runs only. */
  async board({ userId = null, since = null, size = null } = {}, householdId) {
    const config = this.config(householdId);
    const visible = (await this.datastore.findAll(householdId)).filter((r) => r?.run && isRunVisible(r));
    const from = Date.parse(since);
    const today = Number.isFinite(from) ? visible.filter((r) => Date.parse(r.run.started_at) >= from).sort(byStreak) : [];
    const mine = userId ? visible.filter((r) => r.rider?.user_id === userId).sort(byStreak) : [];
    const todayMine = today.filter((r) => r.rider?.user_id === userId);
    return {
      best: mine[0] ? row(mine[0]) : null,
      todayBest: todayMine[0] ? row(todayMine[0]) : null,
      today: today.slice(0, size || config.board_size).map(row),
    };
  }

  /** Unverified runs, newest first, with what flagged them. */
  async review(householdId) {
    return (await this.datastore.findAll(householdId))
      .filter((r) => r?.verification?.status === 'unverified')
      .sort((a, b) => Date.parse(b.run.started_at) - Date.parse(a.run.started_at))
      .map((r) => ({ ...row(r), flags: r.verification.flags || [], reasons: r.verification.reasons || [], signals: r.verification.signals || null }));
  }

  /** A parent verifies a run: it counts from now on. */
  async verify(runId, verifiedBy, householdId) {
    const record = await this.datastore.findById(runId, householdId);
    if (!record) throw coded('run not found', 'NOT_FOUND');
    const next = { ...record, verification: { ...record.verification, status: 'verified', verified_by: verifiedBy || null, verified_at: new Date().toISOString(), previous_status: record.verification?.status ?? null } };
    await this.datastore.update(next, householdId);
    this.logger.info?.('fitness.reflex_ball.run.verified', { runId, userId: record.rider?.user_id ?? null, streak: record.run.streak, verifiedBy: verifiedBy || null, flags: record.verification?.flags || [] });
    return next;
  }
}
