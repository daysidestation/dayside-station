import {
  computeRunStats, hrFromRecord, isRunVisible, judgeRun, resolveReflexBallConfig, runFromRecord, snakeStats, validateRunRecord,
} from '../../../shared/reflexBall.mjs';

const coded = (message, code) => Object.assign(new Error(message), { code });
const byStreak = (a, b) => (b.streak - a.streak) || (Date.parse(a.started_at) - Date.parse(b.started_at));
const DAY_MS = 86_400_000;
// A week that starts at 4 am local touches at most 9 UTC dates.
const MAX_DATES = 9;
// Each player's top runs, kept in the index. Visibility is decided when the
// board is read, so a few hidden runs at the top still leave a visible best.
const INDEX_DEPTH = 20;
const INDEX_SCHEMA = 'reflex-ball-index/v1';
const row = (record) => ({
  run_id: record.run.id, user_id: record.rider.user_id, streak: record.run.streak,
  started_at: record.run.started_at, end_reason: record.run.end_reason, peak_force: record.run.stats?.peak_force ?? null,
  // A round's hits by the ball's count (records saved since 2026-12-18).
  hits: record.round?.hits ?? null,
});
const indexRow = (record) => ({ ...row(record), status: record.verification?.status ?? null, suspect: record.verification?.suspect === true });
const asRecord = (r) => ({ verification: { status: r.status, suspect: r.suspect } });
const publicRow = ({ status, suspect, ...rest }) => { void status; void suspect; return rest; };

/**
 * Reflex Ball runs: save (stats and verdict recomputed here from the run's own
 * punches, with the household's config), the board (the player's best ever from
 * a small index, each player's best this week from the week's folders), and the parent
 * review: verify a held-back run, or void any run. What shows is decided when
 * it is read, under the current anti-cheat mode (see isRunVisible).
 */
export class ReflexBallRunService {
  #queue = Promise.resolve();

  constructor({ datastore, loadConfig = () => null, logger = console, clock = { now: () => Date.now() }, onEvidenceChanged = null } = {}) {
    if (!datastore) throw new Error('ReflexBallRunService requires datastore');
    this.datastore = datastore;
    this.loadConfig = loadConfig;
    this.logger = logger;
    this.clock = clock;
    this.onEvidenceChanged = onEvidenceChanged;
  }

  /** Tell the economy's Rewards Board the week's streaks may have changed. */
  #evidenceChanged() {
    try { this.onEvidenceChanged?.('fitness.reflex-ball-run'); } catch { /* never fails the save */ }
  }

  config(householdId) { return resolveReflexBallConfig(this.loadConfig(householdId)?.reflex_ball); }
  mode(householdId) { return this.config(householdId).anti_cheat.mode; }
  isVisible(record, householdId) { return isRunVisible(record, this.mode(householdId)); }

  /** Index writes one at a time (read, change, write). */
  #serial(fn) {
    const next = this.#queue.then(fn, fn);
    this.#queue = next.catch(() => {});
    return next;
  }

  async #index(householdId) {
    const stored = await this.datastore.readIndex?.(householdId);
    if (stored?.schema === INDEX_SCHEMA && stored.players) return stored;
    // First read (or a lost index): build it once from the stored runs.
    const all = (await this.datastore.findAll(householdId)).filter((r) => r?.run && r?.rider?.user_id);
    const index = { schema: INDEX_SCHEMA, players: {} };
    for (const record of all) this.#place(index, record);
    await this.datastore.writeIndex?.(index, householdId);
    this.logger.info?.('fitness.reflex_ball.index.rebuilt', { householdId: householdId ?? null, runs: all.length, players: Object.keys(index.players).length });
    return index;
  }

  #place(index, record) {
    const userId = record.rider.user_id;
    const rows = (index.players[userId] || []).filter((r) => r.run_id !== record.run.id);
    rows.push(indexRow(record));
    rows.sort(byStreak);
    index.players[userId] = rows.slice(0, INDEX_DEPTH);
  }

  #reindex(record, householdId) {
    return this.#serial(async () => {
      const index = await this.#index(householdId);
      this.#place(index, record);
      await this.datastore.writeIndex?.(index, householdId);
    });
  }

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
    // The stored stats and verdict are the server's, computed from the punches.
    const stored = { ...record, run: { ...record.run, stats: snakeStats(stats) }, verification };
    const file = await this.datastore.create(stored, householdId);
    await this.#reindex(stored, householdId);
    this.#evidenceChanged();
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
  async listVisibleByDate(date, householdId) {
    const mode = this.mode(householdId);
    return (await this.datastore.findByDate(date, householdId) || []).filter((r) => r?.run && isRunVisible(r, mode));
  }

  /** The UTC date folders from `fromMs` to `toMs` (runs are filed by their UTC start date). */
  #datesBetween(fromMs, toMs) {
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) return [];
    const dates = [];
    for (let at = Date.parse(new Date(fromMs).toISOString().slice(0, 10)); at <= toMs && dates.length < MAX_DATES; at += DAY_MS) {
      dates.push(new Date(at).toISOString().slice(0, 10));
    }
    return dates;
  }

  /**
   * Every visible run started in [fromMs, toMs), best first. Of equal streaks
   * the earlier comes first: a tie does not take the lead.
   */
  async periodRuns(window, householdId) {
    return (await this.readPeriod(window, householdId)).runs;
  }

  /**
   * `periodRuns`, and from the same pass `unread`: the ids of the run files that
   * could hold a run of the period but are not whole records, or have gone,
   * `unreadable`: those that would not open, and `fresh`: whether the store
   * only started to read the period in the last hour.
   */
  async readPeriod({ fromMs, toMs = Infinity }, householdId) {
    const mode = this.mode(householdId);
    const rows = [];
    const unread = [];
    const unreadable = [];
    let fresh = null; // as the period's first day says: a later day is new to the store each morning
    for (const date of this.#datesBetween(fromMs, Math.min(toMs, this.clock.now()))) {
      const day = await this.datastore.readDate(date, householdId);
      unread.push(...day.unread);
      unreadable.push(...(day.unreadable ?? []));
      fresh ??= day.fresh === true;
      for (const record of day.runs) {
        if (!Number.isFinite(record.run?.streak) || !record.rider?.user_id) { unread.push(record.run?.id ?? date); continue; }
        if (!isRunVisible(record, mode)) continue;
        const at = Date.parse(record.run.started_at);
        if (at >= fromMs && at < toMs) rows.push(row(record));
      }
    }
    return { runs: rows.sort(byStreak), unread, unreadable, fresh: fresh === true };
  }

  /** Each player's best visible run started in [fromMs, toMs), best first. */
  async periodBests(window, householdId) {
    const seen = new Set();
    return (await this.periodRuns(window, householdId)).filter((r) => !seen.has(r.user_id) && seen.add(r.user_id));
  }

  /** The player's best ever (from the index), and everyone's best since `since` (the start of the week), visible runs only. */
  async board({ userId = null, since = null, size = null } = {}, householdId) {
    const config = this.config(householdId);
    const mode = config.anti_cheat.mode;
    const week = await this.periodBests({ fromMs: Date.parse(since) }, householdId);
    let best = null;
    if (userId) {
      const index = await this.#serial(() => this.#index(householdId));
      best = (index.players[userId] || []).find((r) => isRunVisible(asRecord(r), mode)) || null;
    }
    return {
      best: best ? publicRow(best) : null,
      weekBest: week.find((r) => r.user_id === userId) ?? null,
      week: week.slice(0, size || config.board_size),
    };
  }

  /**
   * For an admin: the runs held back (unverified, or suspect under `mark`),
   * newest first with what flagged them, and each player's current best (to
   * void a bogus one). Admin only, so it may read every run.
   */
  async review(householdId) {
    const mode = this.mode(householdId);
    const runs = (await this.datastore.findAll(householdId))
      .filter((r) => r?.run && r.verification?.status !== 'void' && !isRunVisible(r, mode))
      .sort((a, b) => Date.parse(b.run.started_at) - Date.parse(a.run.started_at))
      .map((r) => ({ ...row(r), status: r.verification.status, flags: r.verification.flags || [], reasons: r.verification.reasons || [], signals: r.verification.signals || null }));
    const index = await this.#serial(() => this.#index(householdId));
    const bests = Object.values(index.players)
      .map((rows) => rows.find((r) => isRunVisible(asRecord(r), mode)))
      .filter(Boolean)
      .sort(byStreak)
      .map(publicRow);
    return { runs, bests };
  }

  async #mark(runId, householdId, status, fields) {
    const record = await this.datastore.findById(runId, householdId);
    if (!record) throw coded('run not found', 'NOT_FOUND');
    const next = { ...record, verification: { ...record.verification, status, ...fields, previous_status: record.verification?.status ?? null } };
    await this.datastore.update(next, householdId);
    await this.#reindex(next, householdId);
    this.#evidenceChanged();
    return { record, next };
  }

  /** An admin verifies a run: it counts from now on. */
  async verify(runId, verifiedBy, householdId) {
    const { record, next } = await this.#mark(runId, householdId, 'verified', { verified_by: verifiedBy || null, verified_at: new Date(this.clock.now()).toISOString() });
    this.logger.info?.('fitness.reflex_ball.run.verified', { runId, userId: record.rider?.user_id ?? null, streak: record.run.streak, verifiedBy: verifiedBy || null, flags: record.verification?.flags || [] });
    return next;
  }

  /** An admin voids a run: it never counts or shows again (kept on disk). */
  async void(runId, voidedBy, householdId) {
    const { record, next } = await this.#mark(runId, householdId, 'void', { voided_by: voidedBy || null, voided_at: new Date(this.clock.now()).toISOString() });
    this.logger.info?.('fitness.reflex_ball.run.voided', { runId, userId: record.rider?.user_id ?? null, streak: record.run.streak, voidedBy: voidedBy || null, previousStatus: record.verification?.status ?? null });
    return next;
  }
}
