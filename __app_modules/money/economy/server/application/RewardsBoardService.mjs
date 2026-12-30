import { visibleContest } from '../../portable/contestVisibility.mjs';
/**
 * Read the weekly rewards and current Gold balances.
 *
 * DISPLAY ONLY. A finished board (with the priced week it folded) is kept
 * until new evidence, so repeated and simultaneous reads cost one computation:
 *   - `invalidate()` drops every kept board. The composition calls it on each
 *     evidence fact on the bus (coins moved, School facts, a workout ended, a
 *     state gate observed: `watchRewardsBoardEvidence`) and from each writer that
 *     announces nothing (`createEvidenceChangedHook`: races, glider runs,
 *     workouts, board games, rungs, pieces, Polish, challenge attempts); a
 *     board older than `keepMs` (60 s) is computed again, a backstop only;
 *   - the key is the week asked for (null = today's study day), the earn-rules
 *     revision and the catalog mode, so a rules edit is seen at once. It does
 *     not include the roster: a roster change shows at the next drop or 60 s;
 *   - a computation overtaken by an invalidation answers the readers that
 *     joined it but is never kept, and later readers never join it;
 *   - `fresh` is never answered from a kept board and never joins a
 *     computation another reader started: it always computes with the evidence
 *     read now (the piano picker looks fresh the moment a game ends, with no
 *     settle). Its result becomes the kept board for the shared readers after it;
 *   - a caller that passes its own priced `roster` bypasses all of this.
 * Payouts, credit and the bank never read it: they price through
 * EarningsPreviewService themselves.
 */
import { scopedRewards } from './rewardScope.mjs';
import { settlementPlan, weeklySilver } from './settlementPlan.mjs';
import { fromUnits, sumCoins } from '../domain/coins.mjs';
import { buildRewardsBoard, rewardDetails, rewardContexts, contestReading } from '../domain/earnings/rewards.mjs';
import { ringAmount } from '../domain/earnings/index.mjs';

const KEEP_MS = 60_000;
const MAX_KEPT = 8;

/**
 * Silver a learner's unfinished workouts will pay, and when: the week's rings
 * priced as they stand, less the finished workouts' part (what the payout pays
 * now). Null when no workout is waiting or it crosses no new silver step.
 */
export function silverOnTheWay(learner) {
  const line = (learner?.lines ?? []).find(l => l.kind === 'ring-threshold');
  const waiting = (line?.sessions ?? []).filter(s => !s.final && s.rings > 0 && Number.isFinite(s.finalAtMs));
  if (!waiting.length || !line.priced?.rate) return null;
  const total = line.sessions.reduce((sum, s) => sum + (Number.isFinite(s.rings) ? s.rings : 0), 0);
  const unfinished = waiting.reduce((sum, s) => sum + s.rings, 0);
  const amount = ringAmount(line.priced, total).silver - ringAmount(line.priced, total - unfinished).silver;
  return amount > 0 ? { amount, at: new Date(Math.max(...waiting.map(s => s.finalAtMs))).toISOString() } : null;
}
export class RewardsBoardService {
  #preview; #weekTerms; #rules; #economy; #config; #logger; #now; #keepMs;

  #generation = 0; // bumped by invalidate(): a computation from an older generation is never kept
  #kept = new Map(); // key -> { at, value: {roster, board} } (at = when its evidence was read)
  #contestsLogged = new Map(); // contestId -> the reading last logged
  #running = new Map(); // key -> [{ startedAt, generation, fresh, promise }]
  #stats = { computed: 0, kept: 0, joined: 0, invalidations: 0 };

  /**
   * @param {object} deps
   * @param {{roster: Function}} deps.preview - EarningsPreviewService
   * @param {{get: Function}} deps.rules - EarnRulesService
   * @param {{peekBalance: Function, hasUser?: Function}} deps.economy - EconomyService
   * @param {{catalog: () => {mode: string}}} deps.config
   * @param {() => number} [deps.now] - ms clock for the backstop age
   * @param {number} [deps.keepMs=60000] - backstop age of a kept board
   */
  constructor({ preview, rules, weekTerms = null, economy, config, logger = console, now = () => Date.now(), keepMs = KEEP_MS }) {
    if (!preview?.roster) throw new Error('RewardsBoardService requires preview');
    if (!rules?.get) throw new Error('RewardsBoardService requires rules');
    if (!economy?.peekBalance) throw new Error('RewardsBoardService requires economy');
    if (!config?.catalog) throw new Error('RewardsBoardService requires config');
    this.#weekTerms = weekTerms;
    this.#preview = preview; this.#rules = rules; this.#economy = economy; this.#config = config; this.#logger = logger;
    this.#now = now; this.#keepMs = keepMs;
  }

  /** Drop every kept board: new evidence (coins, a School fact, a workout). Running computations finish but are not kept. */
  invalidate(reason = null) {
    this.#generation += 1;
    this.#kept.clear();
    this.#stats.invalidations += 1;
    this.#logger.debug?.('economy.rewards.board.invalidated', { reason });
  }

  /** `{computed, kept, joined, invalidations, size}` since boot. */
  stats() { return { ...this.#stats, size: this.#kept.size }; }

  #isUser(id) { return typeof this.#economy.hasUser !== 'function' || this.#economy.hasUser(id); }

  async #wallets(learnerId) {
    if (!this.#isUser(learnerId)) return { gold: null };
    try {
      const wallet = await this.#economy.peekBalance(learnerId);
      return { available: wallet?.silver ?? null, gold: wallet?.gold ?? null };
    } catch (err) {
      this.#logger.warn?.('economy.gems.wallets-unavailable', { learnerId, error: err?.message ?? String(err) });
      return { gold: null };
    }
  }

  /**
   * The board for the week holding `week` (any study day; null = this week).
   * `fresh` reads the achievement evidence now rather than the minute-shared copy,
   * and never answers from a kept board.
   * `roster` is a priced week the caller already holds (`preview.roster({week, fresh})`
   * for the same week): the board folds it instead of pricing the roster again —
   * the fitness standings read both, and two rosters doubled every school read.
   * It is folded on the spot, never kept.
   */
  async board({ week = null, fresh = false, roster: priced = null } = {}) {
    const mode = this.#config.catalog().mode;
    if (mode === 'off') return { mode, week: null, learners: [], rewards: { gems: [], personal: {}, legacy: false } };
    if (priced) {
      const t0 = Date.now();
      const ruleset = this.#weekTerms ? await this.#weekTerms.rulesFor(priced.windows?.school?.from ?? week) : await this.#rules.get();
      const tWallets = Date.now();
      const { board, stages } = await this.#fold({ ruleset, roster: priced, mode });
      this.#log('given', { board, fresh, ms: Date.now() - t0, stages: { rulesMs: tWallets - t0, ...stages } });
      return board;
    }
    return structuredClone((await this.#read({ week, fresh, mode })).board);
  }

  /**
   * The priced week the board folds (`EarningsPreviewService.roster` shape),
   * shared with the board: display only (`GET /earnings/preview`).
   */
  async pricedWeek({ week = null } = {}) {
    const mode = this.#config.catalog().mode;
    if (mode === 'off') return this.#preview.roster({ week });
    return structuredClone((await this.#read({ week, fresh: false, mode })).roster);
  }

  // Application-only evidence, including non-enumerable certification keys.
  async eventEvidence() {
    const mode = this.#config.catalog().mode;
    if (mode !== 'live') return null;
    const { roster, board, details, at } = await this.#read({ week: null, fresh: false, mode });
    return { week: board.week, learners: roster.learners, details, at };
  }

  // Keep the shared evidence private. Every response is derived anew using
  // the subjects and fields admitted for this request.
  async view({ scope, learnerId = null, week = null, fresh = false }) {
    const mode = this.#config.catalog().mode;
    const data = mode === 'off' ? { board: await this.board(), at: this.#now() } : await this.#read({ week, fresh, mode });
    const { board, roster, ruleset, wallets, at, terms } = data;
    const allowed = field => scope.fields.includes(field);
    const full = scope.contexts.includes('earnings');
    const relevant = row => full || row.contexts.some(c => scope.contexts.includes(c));
    const peers = new Set(board.learners.map(l => l.learnerId).filter(id => (scope.peers ?? scope.subjects).includes(id)));
    const visible = id => peers.has(id);
    const selected = scope.subjects.includes(learnerId) && roster?.learners.find(l => l.learnerId === learnerId);
    const details = data.details ?? { contests: [], goals: new Map() };
    const contests = allowed('standings') || allowed('rewards') ? details.contests.filter(relevant).map(row => visibleContest(row, visible)) : [];
    if (selected && (allowed('progress') || allowed('rewards'))) {
      for (const contest of contests) {
        const review = selected.lines?.find(line => line.ruleId === contest.ruleId)?.review;
        if (review) contest.review = review.state;
      }
    }
    const result = scopedRewards(board, scope);
    if (allowed('silver')) {
      const priced = new Map(roster?.learners.map(l => [l.learnerId, l]));
      for (const row of result.learners) {
        row.available = wallets[row.learnerId]?.available ?? null;
        const onTheWay = silverOnTheWay(priced.get(row.learnerId));
        if (onTheWay) row.onTheWay = onTheWay;
      }
    }
    const participants = new Set(contests.flatMap(c => [...c.leaderIds, ...c.holderIds, ...c.contenderIds,
      ...c.standings.map(s => s.learnerId)]));
    for (const { learnerId: id, name } of board.learners) {
      if (participants.has(id) && !scope.subjects.includes(id)) result.learners.push({ learnerId: id, ...(name && { name }) });
    }
    const profile = selected && board.rewards.personal[learnerId];
    const available = selected && allowed('silver') ? wallets[learnerId]?.available ?? null : null;
    const privateView = Boolean(selected && allowed('gold'));
    const goals = selected && (allowed('progress') || (!scope.screen && allowed('rewards'))) ? details.goals.get(learnerId).filter(relevant) : [];
    const started = privateView && roster.today >= board.week;
    const closed = started && (Date.parse(roster.today) >= Date.parse(board.week) + 7 * 86400000
      || (terms && this.#weekTerms.dueWeek?.() >= board.week));
    const current = started && !closed;
    const history = privateView ? await this.#history(learnerId, board.week, closed ? terms : null, available) : null;
    const settlement = privateView ? projectSettlement({ terms, history, learnerId, available, week: board.week,
      convert: this.#config.catalog().week_close?.convert,
      contests: details.contests, goals: details.goals.get(learnerId), current }) : null;
    const achievements = selected && allowed('rewards') ? {
      medallions: full || scope.contexts.includes('piano') ? profile.medallions : null,
      trophies: profile.trophies.filter(t => relevant({ contexts: rewardContexts(t.activity) })),
      trophyUnavailable: profile.trophyUnavailable,
    } : null;
    return structuredClone({ ...result, revision: roster?.rulesRevision ?? ruleset?.revision ?? null,
      freshness: { asOf: new Date(at).toISOString(), fresh }, learnerId: selected ? learnerId : null,
      wallet: { available, ...(privateView ? { gold: profile.gold } : {}) },
      period: { earned: selected && allowed('silver') ? profile.silver : null, spent: history?.spent ?? null,
        pending: selected && allowed('silver') ? selected.pending?.silver ?? null : null },
      goals, contests, achievements, ...(allowed('progress') && { areaProgress: true }), actions: scope.actions, settlement });
  }

  async #history(id, week, closedTerms, available) {
    if (!this.#isUser(id) || !this.#economy.getHistory) return null;
    try {
      const { fromMs, untilMs } = this.#preview.studyWeekBounds?.(week)
        ?? { fromMs: Date.parse(week), untilMs: Date.parse(week) + 7 * 86400000 };
      // Include carry-in and subsequent spends for an approved prior week.
      const cutoff = closedTerms ? this.#weekTerms.closeMs?.(week) : null;
      const entries = await this.#economy.getHistory(id, Number.isFinite(cutoff)
        ? { appendOrder: true } : { since: new Date(fromMs).toISOString() });
      const fold = Number.isFinite(cutoff) ? weeklySilver(entries, closedTerms, cutoff, 'close:' + id + ':' + week) : null;
      // An incomplete read or a wallet change during projection cannot prove
      // that all of last week's Silver has settled.
      const projectedSilver = fold && fold.total === available ? fold.projectedSilver : null;
      let spent = 0;
      const credits = [];
      const silverCredits = [];
      const reversed = new Set(entries.filter(t => t.meta?.market?.type === 'reversal')
        .map(t => t.meta.market.links?.reverses + ':gold'));
      for (const t of entries) {
        const time = Date.parse(t.at);
        if ((t.currency ?? 'silver') === 'silver' && t.kind === 'spend' && time >= fromMs && time < untilMs
            && (!t.meta?.market || ['purchase', 'pool-spend', 'settle'].includes(t.meta.market.type))) spent -= t.delta;
        if (t.currency !== 'gold' || reversed.has(t.id)) continue;
        if (t.kind === 'convert' && t.ref?.startsWith('close:' + id + ':' + week + ':')) {
          silverCredits.push(t.delta);
        } else if (t.meta?.market?.links?.week === week && t.meta.market.links.award) {
          credits.push(t.delta);
        }
      }
      return { spent, projectedSilver, converted: sumCoins('gold', silverCredits), posted: sumCoins('gold', [...silverCredits, ...credits]) };
    } catch (error) {
      this.#logger.warn?.('economy.rewards.history-unavailable', { learnerId: id, error: error.message });
      return null;
    }
  }

  async #read({ week, fresh, mode }) {
    const t0 = Date.now();
    const ruleset = this.#weekTerms ? await this.#weekTerms.rulesFor(week) : await this.#rules.get();
    const today = week ? null : (this.#preview.currentStudyDay?.() ?? null);
    const key = `${week ?? `today:${today}`}|${ruleset?.revision ?? ''}|${mode}`;
    const now = this.#now();
    if (!fresh) {
      const hit = this.#kept.get(key);
      if (hit && now - hit.at < this.#keepMs) {
        this.#stats.kept += 1;
        this.#log('kept', { board: hit.value.board, fresh, ms: Date.now() - t0, ageMs: now - hit.at });
        return hit.value;
      }
    }
    const runs = this.#running.get(key) ?? [];
    // Shared readers join any computation not overtaken; a fresh read never joins.
    const joinable = fresh ? null : runs.find((r) => r.generation === this.#generation);
    if (joinable) {
      this.#stats.joined += 1;
      const value = await joinable.promise;
      this.#log('joined', { board: value.board, fresh, ms: Date.now() - t0 });
      return value;
    }
    const run = { startedAt: now, generation: this.#generation, fresh, promise: null };
    run.promise = this.#compute({ week, fresh, ruleset, mode, rulesMs: Date.now() - t0 });
    this.#running.set(key, [...runs, run]);
    this.#stats.computed += 1;
    try {
      const value = await run.promise;
      // Never keep an answer overtaken by new evidence, nor one older than what is kept.
      const held = this.#kept.get(key);
      if (run.generation === this.#generation && !(held && held.at > run.startedAt)) {
        this.#kept.delete(key);
        this.#kept.set(key, { at: run.startedAt, value });
        while (this.#kept.size > MAX_KEPT) this.#kept.delete(this.#kept.keys().next().value);
      }
      return value;
    } finally {
      const left = (this.#running.get(key) ?? []).filter((r) => r !== run);
      if (left.length) this.#running.set(key, left); else this.#running.delete(key);
    }
  }

  async #compute({ week, fresh, ruleset, mode, rulesMs }) {
    const t0 = Date.now();
    const roster = await this.#preview.roster({ week, fresh });
    const rosterMs = Date.now() - t0;
    const { board, wallets, stages } = await this.#fold({ ruleset, roster, mode });
    const terms = board.week ? await this.#weekTerms?.forWeek?.(board.week) : null;
    this.#log('computed', { board, fresh, ms: Date.now() - t0 + rulesMs, stages: { rulesMs, rosterMs, ...stages } });
    const details = rewardDetails(board, roster, ruleset, terms);
    if (!week) this.#logContests(details.contests, board.week);
    return { roster, board, wallets, terms, ruleset, at: this.#now(), details };
  }

  async #fold({ ruleset, roster, mode }) {
    const t0 = Date.now();
    const ids = (roster?.learners ?? []).map((l) => l.learnerId);
    const wallets = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await this.#wallets(id)])));
    const t1 = Date.now();
    const board = buildRewardsBoard({ ruleset, week: roster, wallets, mode });
    return { board, wallets, stages: { walletsMs: t1 - t0, buildMs: Date.now() - t1 } };
  }

  /** Each contest's scores and why it stands so, when either changed: a board nobody leads must explain itself. */
  #logContests(contests, week) {
    for (const contest of contests) {
      const reading = { week, status: contest.status, unit: contest.unit, ...contestReading(contest) };
      const state = JSON.stringify(reading);
      if (this.#contestsLogged.get(contest.contestId) === state) continue;
      this.#contestsLogged.set(contest.contestId, state);
      this.#logger.info?.('economy.contest.standings', { contestId: contest.contestId, ...reading });
    }
  }

  #log(served, { board, fresh, ms, stages = null, ageMs = null }) {
    this.#logger.debug?.('economy.rewards.board.read', {
      served, fresh, week: board?.week ?? null, learners: board?.learners?.length ?? 0, contests: board?.rewards.gems.length ?? 0, ms,
      ...(stages ? { stages } : {}), ...(ageMs != null ? { ageMs } : {}),
    });
  }
}

export default RewardsBoardService;

// Price the complete result before removing peers. Hiding a joint holder
// must never inflate another learner's share.
function projectSettlement({ terms, history, learnerId, available, contests, goals, current, week, convert }) {
  // Legacy prices apply only to the open week. Never reprice an older week
  // using today's conversion configuration.
  if (!terms && current) {
    const silverToGold = convert?.find(row => row.from === 'silver' && row.to === 'gold')?.rate;
    if (Number.isFinite(silverToGold) && silverToGold > 0) {
      const prices = Object.fromEntries([...contests, ...goals].filter(row => row.stone).map(row => [row.stone, row.value]));
      terms = { week, silverToGold, prices };
    }
  }
  const posted = history?.posted ?? null;
  let projected = null;
  const silver = current ? available : history?.projectedSilver;
  if (terms && history && Number.isSafeInteger(available) && Number.isSafeInteger(silver)) {
    const rows = settlementPlan(terms,
      contests.map(c => ({ ...c, prize: { name: c.stone } })),
      goals.map(goal => ({ ...goal, learnerId })), { [learnerId]: silver });
    const micros = rows.filter(p => p.beneficiary === learnerId).reduce((sum, p) => sum + p.creditMicros, 0);
    projected = sumCoins('gold', [current ? history.converted : 0, fromUnits(micros)]);
  }
  return { posted, projected, provisional: current || posted == null || projected == null || projected !== posted };
}
