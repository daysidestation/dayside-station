/**
 * Pays what the weekly earnings preview says was earned. The preview and the
 * payout share one evaluator (`EarningsPreviewService` → `evaluateEarnings`),
 * so the board's "this week's silver" and the ledger cannot disagree.
 *
 * Per settle: read the catalog mode, preview the learner's week, and for each
 * `earned` line mint every currency it pays (silver under the line's `ref`,
 * gems under `${ref}:gems`, pearls under `${ref}:pearls`). `EconomyService.mint` is idempotent on that ref
 * across the whole ledger and pays only the shortfall, so settling again is
 * free and a line that grew since the last settle pays the difference.
 *
 *   off      nothing: no preview, no ledger, no per-line logs
 *   dry-run  logs `economy.payout.would-mint`, writes nothing
 *   live     mints
 *
 * `indeterminate` and `pending` lines are never paid (H9): evidence missing
 * is not evidence of work, and an open period is not over.
 *
 * A closed contest of an award week (from the rules' `awardsFrom` on) is
 * recorded before it is paid: the first live settle to price it, a loser's
 * too, writes its winners down (`IContestResults`) and every settle after pays
 * from that record, so a late score never pays one contest twice. When the
 * winners cannot be recorded, or were recorded otherwise since the week was
 * priced, the contest line is held and the learner's other lines still pay.
 * One contest has one gem a week: a rule whose contest is on record under
 * another rule id (a renamed rule) is held too.
 *
 * A payment the ledger refuses is counted as `failed`, warned about, and tried
 * again by the next settle; the entries after it still pay. A corrupt ledger
 * (CORRUPT_LEDGER) stops the settle and is thrown.
 *
 * Settles repeat (every event, every hour), so per-line logs (`would-mint`,
 * `held`, `bad-amount`, `mint-failed`, `contest-*`) fire only when that line's status or
 * amount changed since this process last logged it, and the per-settle summary is `debug`
 * unless something minted or a count moved.
 */
import { paidRefOf, isCoinAmount, quantize, sumCoins } from "../domain/index.mjs";
import { ringAmount, CONTEST_KINDS } from "../domain/earnings/index.mjs";

const CURRENCIES = ['silver', 'gems', 'pearls'];
const HELD = new Set(['indeterminate', 'pending']);

/** The ledger ref one currency of an earning line is paid under. Stable across runs. */
export function payoutRef(lineRef, currency) {
  return currency === 'silver' ? lineRef : `${lineRef}:${currency}`;
}

const message = (err) => err?.message ?? String(err);

/**
 * What a ring-threshold line owes, one step per FINISHED workout: the line's
 * final sessions in end order, each priced at the week's running ring total
 * (`ringAmount` over the line's `priced` rule). Minted in order under the
 * line's one ref, each step pays only what the steps before it (and anything
 * already paid) left short, so every workout gets its own entry, a workout
 * that crosses no new silver step writes nothing (its rings roll into the
 * next), and a week already paid at live rates is never paid twice. A
 * running workout, or one still inside the resume window, waits.
 * @returns {Array<{amount: {silver: number, gems: number, pearls: number}, meta: object}>}
 */
export function ringSteps(line) {
  const finals = (line.sessions ?? []).filter((s) => s?.final && Number.isFinite(s.rings) && s.rings > 0)
    .sort((a, b) => (a.endMs ?? a.startMs) - (b.endMs ?? b.startMs));
  let running = 0;
  return finals.map((s) => {
    running += s.rings;
    return {
      amount: ringAmount(line.priced, running),
      meta: { kind: line.kind, count: running, session: { id: s.sessionId, title: s.title ?? null, startMs: s.startMs, rings: s.rings } },
    };
  });
}

/** When this week's unfinished workouts become final: what a settle could not pay yet and nothing else will announce. */
const waitingWorkouts = (result) => [...new Set((result?.lines ?? []).flatMap((line) => (line.kind === 'ring-threshold' ? line.sessions ?? [] : []))
  .filter((s) => !s.final && Number.isFinite(s.finalAtMs)).map((s) => s.finalAtMs))].sort((a, b) => a - b);

const paysPerWorkout = (line) => line.kind === 'ring-threshold' && Array.isArray(line.sessions) && line.priced?.rate;

// The evidence states that pay, for the line kinds that pay per day.
const PAYING_DAY_STATE = { 'school-activity': 'served', 'section-day': 'served', 'day-met': 'met', 'ring-days': 'moved', 'activity-days': 'done' };

/**
 * What the line looked like when it paid, kept on the entry so the bank can
 * say what a payout was for (`historyText`): the line's kind and count (the
 * week's rings for a ring line) and, for the per-day kinds, the days that
 * paid so far. A week line pays its growth in several entries; the days new
 * since the ref's previous entry are the ones this entry paid for.
 * A contest won together names the others: `share: {of, with}`. That needs
 * `learnerId`; an older week, where a tie may pay everyone in full, is given none.
 */
export function payoutMeta(line, learnerId = null) {
  const meta = { kind: line.kind ?? null, count: Number.isFinite(line.count) ? line.count : null };
  // Preserve the activity at payment time, even if a later rule reuses this ID.
  if (line.match?.activity) meta.activity = line.match.activity;
  const state = PAYING_DAY_STATE[line.kind];
  if (state) {
    meta.days = (line.evidence ?? []).filter((e) => e?.state === state && typeof e.day === 'string').map((e) => e.day).sort();
  }
  // A milestone line names what it paid for ("Level 5", "Mountain Pass").
  if (line.kind === 'milestone') {
    const paid = (line.evidence ?? []).filter((e) => e?.state === 'paid');
    meta.items = paid.map((e) => e.label ?? e.key);
    // Beside `items`, in the same order.
    if (paid.some((e) => e.level != null)) meta.levels = paid.map((e) => e.level ?? null);
  }
  if (line.kind === 'activity-variety') {
    if (line.match?.activity === 'piano-certifications') meta.certifications = line.evidence.length;
    else meta.games = (line.evidence ?? []).filter((e) => e?.game).map((e) => e.game);
  }
  if (learnerId && CONTEST_KINDS.has(line.kind) && line.winners?.length > 1) {
    meta.share = { of: line.winners.length, with: line.winners.filter((id) => id !== learnerId) };
  }
  return meta;
}

const sameWinners = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

export class PayoutService {
  #preview; #economy; #config; #contestResults; #logger;
  #lastLogged = new Map(); // `${learnerId}|${ref}` → the status/amount last logged
  #lastSummary = new Map(); // `${learnerId}|${weekId}` → the counts last summarised
  #notAUser = new Set(); // learners already reported as having no wallet

  /**
   * @param {object} deps
   * @param {{preview: Function, roster: Function, currentStudyDay: Function}} deps.preview - EarningsPreviewService
   * @param {{mint: Function, getHistory: Function, hasUser?: Function}} deps.economy - EconomyService
   * @param {{catalog: () => {mode: 'off'|'dry-run'|'live'}}} deps.config - EconomyConfigProjection
   * @param {import('./ports/IContestResults.mjs').IContestResults|null} [deps.contestResults] - without it an award week's contests are held
   */
  constructor({ preview, economy, config, contestResults = null, logger = console }) {
    if (!preview?.preview || !preview?.roster || !preview?.currentStudyDay) throw new Error('PayoutService requires preview');
    if (!economy?.mint || !economy?.getHistory) throw new Error('PayoutService requires economy');
    if (!config?.catalog) throw new Error('PayoutService requires config');
    this.#preview = preview;
    this.#economy = economy;
    this.#config = config;
    this.#contestResults = contestResults;
    this.#logger = logger;
  }

  /**
   * The preview's "today" (its clock, timezone and study-day boundary), so a
   * caller choosing weeks agrees with what `week: null` means.
   */
  currentStudyDay() { return this.#preview.currentStudyDay(); }

  /** The study day an instant falls in (null when the preview cannot say). */
  studyDayFor(ms) { return this.#preview.studyDayFor?.(ms) ?? null; }

  // Per call, so a config reload (dry-run → live) applies without a restart.
  #mode() { return this.#config.catalog().mode; }

  /** Log a per-line event only when its status or amount changed. */
  #logChange(level, event, key, state, data) {
    if (this.#lastLogged.get(key) === state) return;
    this.#lastLogged.set(key, state);
    this.#logger[level]?.(event, data);
  }

  /**
   * A learner on the school roster who is not a household user has no
   * wallet: said once per process, then skipped without a word.
   */
  #isUser(learnerId) {
    if (typeof this.#economy.hasUser !== 'function' || this.#economy.hasUser(learnerId)) return true;
    if (!this.#notAUser.has(learnerId)) {
      this.#notAUser.add(learnerId);
      this.#logger.info?.('economy.payout.not-a-user', { learnerId });
    }
    return false;
  }

  /**
   * One learner's week. `week` is any study day in it; null is the preview's
   * own current study day (4 am boundary). `fresh` bypasses the preview's
   * 60 s achievement cache (a workout that just became final must be seen now). A preview or ledger failure throws.
   *
   * The Admin's backfill and reprice pay through here, so a correction pays
   * exactly the per-ref shortfall a settle would, under the same refs:
   *   dryRun      what this settle would mint (`wouldMint`), whatever the
   *               mode is (still nothing when off), with no per-line logs
   *   correction  `{ batch, week, actor }` stamped on every minted entry's
   *               meta; the journal bridge turns it into the transaction's
   *               `authorized_by` (legacyToJournalSpec)
   * A resolved settle may still owe: `held` lines wait, `failed` payments were refused.
   * @returns {Promise<{minted: object[], skipped: number, held: number, failed: number, mode: string, wouldMint?: object[], reason?: string}>}
   */
  async settle({ learnerId, week = null, fresh = false, dryRun = false, correction = null }) {
    const mode = this.#mode();
    if (mode === 'off') {
      this.#logger.debug?.('economy.payout.off', { learnerId });
      return { minted: [], skipped: 0, held: 0, failed: 0, mode, ...(dryRun ? { wouldMint: [] } : {}) };
    }
    if (!this.#isUser(learnerId)) return { minted: [], skipped: 0, held: 0, failed: 0, mode, reason: 'not-a-user', ...(dryRun ? { wouldMint: [] } : {}) };
    const result = await this.#preview.preview({ learnerId, week, ...(mode === 'live' && !dryRun ? { persistTerms: true } : {}), ...(fresh ? { fresh: true } : {}) });
    if (dryRun) {
      const out = await this.#pay(learnerId, result, 'dry-run', { quiet: true });
      return { ...out, mode };
    }
    return this.#pay(learnerId, result, mode, { correction });
  }

  /** Every learner on the roster, from one roster read. A learner that fails is logged and skipped. `waiting` lists when a learner's unfinished workouts become final. */
  async settleAll({ week = null, fresh = false } = {}) {
    const mode = this.#mode();
    if (mode === 'off') {
      this.#logger.debug?.('economy.payout.off', { learnerId: null });
      return { learners: [], mode };
    }
    const roster = await this.#preview.roster({ week, ...(fresh ? { fresh } : {}), ...(mode === 'live' ? { persistTerms: true } : {}) });
    const learners = [];
    for (const result of roster?.learners ?? []) {
      const { learnerId } = result;
      if (!this.#isUser(learnerId)) {
        learners.push({ learnerId, minted: [], skipped: 0, held: 0, failed: 0, mode, reason: 'not-a-user' });
        continue;
      }
      try {
        learners.push({ learnerId, ...(await this.#pay(learnerId, result, mode)), waiting: waitingWorkouts(result) });
      } catch (err) {
        // A corrupt ledger shard needs a person, not a retry.
        const level = err?.code === 'CORRUPT_LEDGER' ? 'error' : 'warn';
        this.#logger[level]?.('economy.payout.failed', { learnerId, error: message(err), code: err?.code ?? null });
        learners.push({ learnerId, minted: [], skipped: 0, held: 0, failed: 0, mode, error: message(err) });
      }
    }
    return { learners, mode };
  }

  #logUnderAnotherRule(learnerId, line, week, recordedUnder) {
    this.#logChange('warn', 'economy.payout.contest-under-another-rule', `${learnerId}|${line.ref}`, `under|${recordedUnder}`,
      { learnerId, ref: line.ref, ruleId: line.ruleId, week, contest: line.contest, recordedUnder });
  }

  /**
   * Whether an award week's contest line may be paid as priced: its winners
   * are on record (written here when nobody has yet). False holds the line:
   * the record failed, stands under another rule, or names others, and the
   * next settle prices from it.
   * A line with nothing to record (disabled, nobody scored) is as good as paid.
   */
  async #contestRecorded(learnerId, line, week) {
    if (line.decided || !['earned', 'none'].includes(line.status) || !(line.winners?.length || line.silverWinners?.length)) return true;
    const about = { learnerId, ref: line.ref, ruleId: line.ruleId, week, winners: line.winners };
    const key = `${learnerId}|${line.ref}`;
    try {
      if (!this.#contestResults) throw new Error('no contest results store');
      const stored = await this.#contestResults.decide({ week, ruleId: line.ruleId, contest: line.contest ?? null, winners: line.winners,
        ...(line.prize ? { prize: line.prize } : {}),
        ...(line.silverWinners?.length ? { silverWinners: line.silverWinners } : {}),
        ...(line.gemLimit ? { gemLimit: line.gemLimit } : {}) });
      if (stored.ruleId !== line.ruleId) {
        this.#logUnderAnotherRule(learnerId, line, week, stored.ruleId);
        return false;
      }
      if (sameWinners(stored.winners, line.winners)
        && (!line.silverWinners?.length || sameWinners(stored.silverWinners ?? stored.winners, line.silverWinners))) return true;
      this.#logChange('info', 'economy.payout.contest-decided-otherwise', key, `otherwise|${stored.winners}`, { ...about, recorded: stored.winners });
    } catch (err) {
      this.#logChange('warn', 'economy.payout.contest-not-recorded', key, `not-recorded|${message(err)}`, { ...about, error: message(err) });
    }
    return false;
  }

  async #pay(learnerId, result, mode, { quiet = false, correction = null } = {}) {
    const owed = [];
    const weekId = result?.windows?.school?.from ?? null;
    const awardWeek = result?.awardWeek === true;
    let held = 0;
    for (const line of result?.lines ?? []) {
      if (HELD.has(line.status)) {
        held += 1;
        if (!quiet && line.decidedUnder) this.#logUnderAnotherRule(learnerId, line, weekId, line.decidedUnder);
        else if (!quiet) this.#logChange('info', 'economy.payout.held', `${learnerId}|${line.ref}`, line.status,
          { learnerId, ref: line.ref, status: line.status, ruleId: line.ruleId });
        continue;
      }
      const contest = CONTEST_KINDS.has(line.kind);
      if (contest && awardWeek && mode === 'live' && !(await this.#contestRecorded(learnerId, line, weekId))) {
        held += 1;
        continue;
      }
      if (line.status !== 'earned' || !line.ref) continue;
      const kind = contest ? 'prize' : 'earn';
      const steps = paysPerWorkout(line) ? ringSteps(line) : [{ amount: line.amount, meta: payoutMeta(line, awardWeek ? learnerId : null) }];
      for (const step of steps) {
        for (const currency of CURRENCIES) {
          const amount = step.amount?.[currency] ?? 0;
          if (amount === 0) continue;
          const ref = payoutRef(line.ref, currency);
          if (!isCoinAmount(currency, amount)) {
            this.#logChange('warn', 'economy.payout.bad-amount', `${learnerId}|${ref}`, `bad|${amount}`,
              { learnerId, ref, currency, amount, ruleId: line.ruleId });
            continue;
          }
          const award = currency === 'gems' ? line.prize : currency === 'pearls' && line.pearlGold
            ? { name: 'Pearl', gold: line.pearlGold } : null;
          const meta = award ? { ...step.meta, weeklyAward: { ...award, week: weekId } }
            : currency === 'silver' && weekId ? { ...step.meta, earnedWeek: weekId } : step.meta;
          owed.push({ ref, evidenceRef: line.ref, currency, amount, kind, ruleId: line.ruleId, timeliness: line.timeliness ?? null, meta });
        }
      }
    }

    // One up-front all-time read: what is already paid, for the skip count
    // and the dry-run figures. Advisory only: `mint` re-checks under the
    // user lock (strict read, earn/prize only), which keeps a racing settle
    // from paying twice.
    const paid = new Map();
    if (owed.length) {
      for (const t of await this.#economy.getHistory(learnerId)) {
        // Earn/prize pays its ref; a reversal (`reverse:<ref>`) un-pays it.
        const paidRef = paidRefOf(t);
        if (!paidRef) continue;
        const currency = t.currency ?? 'silver';
        const key = `${currency}|${paidRef}`;
        paid.set(key, sumCoins(currency, [paid.get(key), t.delta]));
      }
    }

    const minted = [];
    const wouldMint = [];
    let skipped = 0;
    const failed = new Set(); // refs the ledger refused: a ring line's later steps wait for the first
    for (const entry of owed) {
      if (failed.has(entry.ref)) continue;
      const key = `${entry.currency}|${entry.ref}`;
      const shortfall = quantize(entry.currency, entry.amount - (paid.get(key) ?? 0));
      if (shortfall <= 0) { skipped += 1; continue; }
      // A ring line's later steps share this ref: count what this step pays.
      paid.set(key, entry.amount);
      if (mode === 'dry-run') {
        if (quiet) { wouldMint.push({ ...entry, amount: shortfall }); continue; }
        this.#logChange('info', 'economy.payout.would-mint', `${learnerId}|${entry.ref}`, `would-mint|${shortfall}`,
          { learnerId, ref: entry.ref, currency: entry.currency, amount: shortfall, ruleId: entry.ruleId });
        wouldMint.push({ ...entry, amount: shortfall });
        continue;
      }
      const logKey = `${learnerId}|${entry.ref}`;
      let res;
      try {
        res = await this.#economy.mint(learnerId, {
          currency: entry.currency, amount: entry.amount, kind: entry.kind, ref: entry.ref,
          ruleId: entry.ruleId, timeliness: entry.timeliness, evidenceRef: entry.evidenceRef, source: 'payout',
          meta: correction ? { ...(entry.meta ?? {}), correction } : entry.meta,
        });
      } catch (err) {
        if (err?.code === 'CORRUPT_LEDGER') throw err;
        failed.add(entry.ref);
        this.#logChange('warn', 'economy.payout.mint-failed', logKey, `mint-failed|${shortfall}|${err?.code ?? message(err)}`,
          { learnerId, ref: entry.ref, currency: entry.currency, amount: shortfall, ruleId: entry.ruleId, error: message(err), code: err?.code ?? null });
        continue;
      }
      this.#lastLogged.delete(logKey); // it pays: a later failure is news again
      if (res.minted > 0) minted.push({ ...entry, amount: res.minted, txnId: res.txnId });
      else skipped += 1;
    }

    if (quiet) return { minted, wouldMint, skipped, held, failed: failed.size, mode };
    const counts = { minted: minted.length, wouldMint: wouldMint.length, skipped, held, failed: failed.size };
    const summaryKey = `${learnerId}|${weekId}`;
    const countsKey = JSON.stringify(counts);
    const changed = this.#lastSummary.get(summaryKey) !== countsKey;
    this.#lastSummary.set(summaryKey, countsKey);
    this.#logger[minted.length || changed ? 'info' : 'debug']?.('economy.payout.settled', { learnerId, week: weekId, mode, ...counts });
    return mode === 'dry-run' ? { minted, wouldMint, skipped, held, failed: failed.size, mode } : { minted, skipped, held, failed: failed.size, mode };
  }
}

export default PayoutService;
