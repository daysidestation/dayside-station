/**
 * What each learner's week is worth under the household earn rules — a
 * PREVIEW: it reads evidence and prices it, and writes nothing to any ledger.
 *
 * Two windows (taxonomy D10):
 *   school week     Monday → Sunday study days (term grid, sessions)
 *   ring award week Monday 04:00 → Saturday 12:00 local (the contest closes Saturday noon)
 *
 * Evidence comes through ports the producing contexts implement (School,
 * Fitness); a source that fails makes its lines indeterminate, never zero.
 * In an award week the recorded contest winners (`contestResults`) are read
 * with every pricing, and an unreadable record leaves its contests
 * indeterminate too. An undecided one settles only `CONTEST_GRACE_MS` after its
 * window closes: a session is first saved a minute after it starts, so one from
 * just before the close is not on disk yet when the close comes.
 * Reusable by any surface — teacher console, fitness, admin — through
 * `preview` (one learner) and `roster` (everyone, one standings read).
 */
import { weeklyMedallions } from '../domain/earnings/rewards.mjs';
import { evaluateEarnings, isAwardWeek, withSubjectDone } from "../domain/earnings/index.mjs";
import { quantize } from "../domain/coins.mjs";
import { weekWindowFor } from "../../../../learning/school/server/study-calendar.mjs";
import { studyDayForInstant, studyDayWindowForDate } from "../../../../learning/school/server/domain-study-day.mjs";
import { EntityNotFoundError, ValidationError } from '#domains/core/errors/index.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ACHIEVEMENT_KINDS = new Set(['activity-days', 'activity-contest', 'milestone', 'activity-variety']);
const ACHIEVEMENT_TTL_MS = 60_000;
const CONTEST_CLOSE_HOUR = 12; // Saturday noon, local
const CONTEST_GRACE_MS = 10 * 60_000;

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
const EMPTY_SCHOOL = Object.freeze({ sectionDays: [], days: [], week: null, units: [], debriefs: [] });

export class EarningsPreviewService {
  #rules;
  #weekTerms;
  #school;
  #rings;
  #achievements;
  #contestResults;
  #achievementCache = new Map(); // weekId → {at, promise}: polled surfaces share one read a minute
  #learners;
  #clock;
  #reviewDecisions;
  #timezone;
  #boundaryHour;
  #logger;

  /**
   * @param {object} deps
   * @param {{get: () => Promise<object>}} deps.rules - EarnRulesService (or anything with get())
   * @param {import('./ports/IEarningEvidenceSource.mjs').ISchoolEarningEvidence} deps.schoolEvidence
   * @param {import('./ports/IEarningEvidenceSource.mjs').IRingEvidence} deps.ringEvidence
   * @param {import('./ports/IEarningEvidenceSource.mjs').IAchievementEvidence|null} [deps.achievementEvidence]
   * @param {import('./ports/IContestResults.mjs').IContestResults|null} [deps.contestResults] - without it no contest reads as decided
   * @param {() => Promise<Array<{id: string, name?: string}>>} deps.learners - the school roster
   * @param {() => Date} deps.clock
   * @param {string} deps.timezone
   * @param {number} [deps.boundaryHour=4]
   */
  constructor({ rules, reviewDecisions = () => ({}), weekTerms = null, schoolEvidence, ringEvidence, achievementEvidence = null, contestResults = null, learners, clock, timezone, boundaryHour = 4, logger = console }) {
    if (!rules?.get) throw new Error('EarningsPreviewService requires rules');
    if (!schoolEvidence?.schoolWeek) throw new Error('EarningsPreviewService requires schoolEvidence');
    if (!ringEvidence?.standings) throw new Error('EarningsPreviewService requires ringEvidence');
    if (typeof learners !== 'function') throw new Error('EarningsPreviewService requires learners');
    if (typeof clock !== 'function') throw new Error('EarningsPreviewService requires clock');
    this.#rules = rules;
    this.#weekTerms = weekTerms;
    this.#school = schoolEvidence;
    this.#rings = ringEvidence;
    this.#achievements = achievementEvidence?.week ? achievementEvidence : null;
    this.#contestResults = contestResults;
    this.#learners = learners;
    this.#clock = clock;
    this.#reviewDecisions = reviewDecisions;
    this.#timezone = timezone ?? null;
    this.#boundaryHour = boundaryHour;
    this.#logger = logger;
  }

  /** Today's study day: what `week: null` resolves to (clock, timezone, boundary hour). */
  currentStudyDay() {
    return studyDayForInstant(this.#clock().getTime(), { timezone: this.#timezone, boundaryHour: this.#boundaryHour });
  }

  /** The study day an instant (ms) falls in: the clock's timezone and boundary hour. */
  studyDayFor(ms) {
    return studyDayForInstant(ms, { timezone: this.#timezone, boundaryHour: this.#boundaryHour });
  }

  /** One learner's week. `week` is any study day inside it (default: today's). `fresh` skips the minute-old achievement cache. */
  async preview({ learnerId, week = null, fresh = false, persistTerms = false } = {}) {
    const roster = await this.#roster();
    const learner = roster.find((l) => l.id === learnerId);
    if (!learner) throw new EntityNotFoundError('learner', learnerId);
    const ctx = await this.#context(week, roster, { fresh, persistTerms });
    return this.#price(learner, ctx);
  }

  /** One learner's week (`week`: any study day in it; default the current week), under a name callers can depend on. */
  async quote({ learnerId, week = null } = {}) {
    return this.preview({ learnerId, week });
  }

  /**
   * What finishing `subject` today would add to this learner's week, priced
   * from ONE facts read: the subject alone (`silver`/`gems`/`pearls`), the green-day
   * bonus when `finishesDay` (`dayBonus`), and the rules that moved (`lines`).
   * Null when School's evidence is unavailable or outside the term — a price
   * that could not be checked is no price.
   */
  async ifDone({ learnerId, subject, unitId = null, courseId = null, finishesDay = false } = {}) {
    const roster = await this.#roster();
    const learner = roster.find((l) => l.id === learnerId);
    if (!learner) throw new EntityNotFoundError('learner', learnerId);
    const ctx = await this.#context(null, roster);
    const read = await this.#facts(learner, ctx);
    if (!read.schoolOk || read.outsideTerm) return null;
    const day = ctx.today;
    const actual = this.#evaluate(learner, ctx, read, read.school);
    const base = this.#evaluate(learner, ctx, read, withSubjectDone(read.school, { day, subject, unitId, courseId }));
    const full = finishesDay
      ? this.#evaluate(learner, ctx, read, withSubjectDone(read.school, { day, subject, unitId, courseId, finishesDay: true }))
      : base;
    const more = (now, was, k) => Math.max(0, quantize(k, (now?.[k] ?? 0) - (was?.[k] ?? 0)));
    const gains = (now, was) => ({ silver: more(now, was, 'silver'), gems: more(now, was, 'gems'), pearls: more(now, was, 'pearls') });
    // Earned amounts only: a pending line's amount is not paid (yet).
    const earned = (l) => (l.status === 'earned' ? l.amount : null);
    const byRule = new Map(actual.lines.map((l) => [l.ruleId, earned(l)]));
    const lines = full.lines
      .map((l) => ({ ruleId: l.ruleId, label: l.label, ...gains(earned(l), byRule.get(l.ruleId)) }))
      .filter((l) => l.silver > 0 || l.gems > 0 || l.pearls > 0);
    return {
      ...gains(base.totals, actual.totals),
      dayBonus: gains(full.totals, base.totals),
      lines,
    };
  }

  /** Every learner's week, reading the rules and the ring standings once. */
  async roster({ week = null, fresh = false, persistTerms = false } = {}) {
    const roster = await this.#roster();
    const ctx = await this.#context(week, roster, { fresh, persistTerms });
    // In parallel: each learner's evidence is an independent read, and a
    // serial roster took seconds per learner on a cold verdict cache.
    const learners = await Promise.all(roster.map((learner) => this.#price(learner, ctx)));
    return { windows: ctx.windows, contestClosed: ctx.contestClosed, rulesRevision: ctx.ruleset.revision, today: ctx.today, learners };
  }

  // A display decision needs the current approved roster, never a cached week.
  async displayLearners() {
    return (await this.#roster()).map(learner => learner.id);
  }

  async #roster() {
    const list = await this.#learners();
    return (list ?? []).map((l) => ({ id: l.id ?? l.learnerId, name: l.name ?? l.displayName ?? l.id ?? l.learnerId }))
      .filter((l) => typeof l.id === 'string' && l.id);
  }

  studyWeekBounds(week) {
    const { fromMs, schoolEndMs } = this.#windows(week);
    return { fromMs, untilMs: schoolEndMs };
  }

  #windows(week) {
    const nowMs = this.#clock().getTime();
    const day = week ?? this.currentStudyDay();
    if (!DAY.test(day ?? '')) throw new ValidationError('week must be a study day (YYYY-MM-DD)', { code: 'INVALID_WEEK', field: 'week', value: week });
    const school = weekWindowFor(day);
    const opts = { timezone: this.#timezone };
    const fromMs = studyDayWindowForDate(school.from, { ...opts, boundaryHour: this.#boundaryHour })?.startAtMs;
    const toMs = studyDayWindowForDate(addDays(school.from, 5), { ...opts, boundaryHour: CONTEST_CLOSE_HOUR })?.startAtMs;
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) throw new ValidationError('week is not a real date', { code: 'INVALID_WEEK', field: 'week', value: week });
    const schoolEndMs = studyDayWindowForDate(addDays(school.to, 1), { ...opts, boundaryHour: this.#boundaryHour })?.startAtMs;
    return {
      school,
      rings: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
      fromMs, toMs, contestClosed: nowMs >= toMs, schoolEndMs,
      graceOver: { rings: nowMs >= toMs + CONTEST_GRACE_MS, school: nowMs >= schoolEndMs + CONTEST_GRACE_MS },
      today: studyDayForInstant(nowMs, { timezone: this.#timezone, boundaryHour: this.#boundaryHour }),
    };
  }

  async #context(week, roster, { fresh = false, persistTerms = false } = {}) {
    const w = this.#windows(week);
    const { rules: ruleset, draw } = this.#weekTerms
      ? await this.#weekTerms.earningsFor(w.school.from, { persist: persistTerms })
      : { rules: await this.#rules.get() };
    let standings = null;
    try {
      standings = await this.#rings.standings({ learnerIds: roster.map((l) => l.id), fromMs: w.fromMs, toMs: w.toMs });
    } catch (err) {
      this.#logger.warn?.('economy.earnings.rings-unavailable', { error: err?.message ?? String(err) });
    }
    let achievements = null;
    if (this.#achievements && ruleset.rules.some((r) => ACHIEVEMENT_KINDS.has(r.kind))) {
      try {
        achievements = await this.#cachedAchievements(w, roster, { fresh });
      } catch (err) {
        this.#logger.warn?.('economy.gems.evidence-unavailable', { source: 'all', error: err?.message ?? String(err) });
      }
    }
    const awardWeek = isAwardWeek(ruleset, w.school.from);
    let decided = null;
    const previousWins = new Map();
    let contestResultsOk = true;
    if (awardWeek && this.#contestResults) {
      try {
        decided = await this.#contestResults.week(w.school.from);
        const policy = ruleset.gemLimits?.filter(x => x.from <= w.school.from).at(-1);
        for (let i = 1; i <= (policy?.cooldownWeeks ?? 0); i++) {
          const monday = new Date(Date.parse(w.school.from) - i * 7 * 86400000).toISOString().slice(0, 10);
          if (!isAwardWeek(ruleset, monday)) break;
          for (const record of Object.values(await this.#contestResults.week(monday))) {
            if (!record.contest) continue;
            if (!previousWins.has(record.contest)) previousWins.set(record.contest, new Set());
            for (const id of record.winners) previousWins.get(record.contest).add(id);
          }
        }
      } catch (err) {
        contestResultsOk = false;
        this.#logger.warn?.('economy.earnings.contest-results-unavailable', { week: w.school.from, error: err?.message ?? String(err) });
      }
    }
    return {
      reviews: ruleset.rules.some(rule => rule.requiresApproval) ? this.#reviewDecisions(w.school.from) : {},
      reviewsClosed: this.#clock().getTime() >= this.#weekTerms?.closeMs?.(w.school.from),
      ruleset, draw, standings, contestClosed: w.contestClosed, graceOver: w.graceOver, today: w.today, achievements, awardWeek, decided, previousWins, contestResultsOk,
      windows: { school: w.school, rings: w.rings },
    };
  }

  /**
   * Drop the minute-shared achievement copy, so the next read (shared or not)
   * reads the evidence again. Called on each evidence fact on the bus
   * (`watchRewardsBoardEvidence`); a read already running is not kept.
   */
  invalidateAchievements() {
    this.#achievementCache.clear();
  }

  /**
   * The week's achievement evidence, shared for a minute so polled surfaces
   * (fitness standings, the school board) cost one read a minute. `fresh`
   * joins a pending read but replaces a completed copy: a person just opened the Rewards Board,
   * or a race just landed, and a minute-old read would miss it (2026-11-04: a
   * race-of-the-week lead did not show until the page was reloaded).
   */
  #cachedAchievements(w, roster, { fresh = false } = {}) {
    const key = `${w.school.from}|${roster.map((l) => l.id).join(',')}`;
    const nowMs = this.#clock().getTime();
    const hit = this.#achievementCache.get(key);
    if (hit && (hit.pending || (!fresh && nowMs - hit.at < ACHIEVEMENT_TTL_MS))) return hit.promise;
    const promise = this.#readAchievements(w, roster);
    const entry = { at: nowMs, promise, pending: true };
    this.#achievementCache.set(key, entry);
    promise.then(
      () => { entry.pending = false; },
      () => { if (this.#achievementCache.get(key) === entry) this.#achievementCache.delete(key); },
    );
    for (const [k, v] of this.#achievementCache) {
      if (!v.pending && nowMs - v.at >= ACHIEVEMENT_TTL_MS) this.#achievementCache.delete(k);
    }
    return promise;
  }

  async #readAchievements(w, roster) {
    return this.#achievements.week({
      learnerIds: roster.map((l) => l.id),
      week: w.school,
      schoolMs: { fromMs: w.fromMs, toMs: w.schoolEndMs },
      ringMs: { fromMs: w.fromMs, toMs: w.toMs },
      contestClosed: w.contestClosed,
      today: w.today,
      studyDay: (ms) => studyDayForInstant(ms, { timezone: this.#timezone, boundaryHour: this.#boundaryHour }),
    });
  }

  /**
   * Finished workouts summed per study day (by start, 4 am boundary) — what a
   * ring-days rule counts. A running workout, or one still inside its resume
   * window, waits: a day it would move is not moved until it is final.
   */
  #ringDays(sessions) {
    const byDay = new Map();
    for (const s of sessions) {
      if (!s?.final || !Number.isFinite(s.rings) || s.rings <= 0 || !Number.isFinite(s.startMs)) continue;
      const day = studyDayForInstant(s.startMs, { timezone: this.#timezone, boundaryHour: this.#boundaryHour });
      byDay.set(day, (byDay.get(day) ?? 0) + s.rings);
    }
    return [...byDay].map(([day, rings]) => ({ day, rings })).sort((a, b) => (a.day < b.day ? -1 : 1));
  }

  async #price(learner, ctx) {
    const read = await this.#facts(learner, ctx);
    return this.#evaluate(learner, ctx, read, read.school);
  }

  /** The school and ring reads for one learner — the evidence, unpriced. */
  async #facts(learner, ctx) {
    let school = EMPTY_SCHOOL;
    let schoolOk = true;
    try {
      school = { ...EMPTY_SCHOOL, ...(await this.#school.schoolWeek({ learnerId: learner.id, week: ctx.windows.school })) };
    } catch (err) {
      schoolOk = false;
      this.#logger.warn?.('economy.earnings.school-unavailable', { learnerId: learner.id, error: err?.message ?? String(err) });
    }
    const standing = Array.isArray(ctx.standings) ? ctx.standings.find((s) => s.learnerId === learner.id) : null;
    const rings = Array.isArray(ctx.standings) ? (standing?.rings ?? 0) : null;
    const ringSessions = Array.isArray(standing?.sessions) ? standing.sessions : [];
    const ringDays = Array.isArray(ctx.standings) ? this.#ringDays(ringSessions) : null;
    const outsideTerm = schoolOk && school.coverage === 'outside-term';
    return { school, schoolOk, outsideTerm, rings, ringSessions, ringDays };
  }

  #evaluate(learner, ctx, { schoolOk, outsideTerm, rings, ringSessions, ringDays }, school) {
    const achieved = ctx.achievements?.learners?.[learner.id] ?? { days: {}, milestones: {} };
    const result = evaluateEarnings({
      ruleset: ctx.ruleset, draw: ctx.draw, reviews: ctx.reviews, reviewsClosed: ctx.reviewsClosed,
      learnerId: learner.id,
      facts: {
        ...school, rings, ringSessions, ringDays,
        achievements: ctx.achievements
          // Unknown for everybody, and unknown for this learner alone: neither is "not earned".
          ? { ...achieved, unavailable: [...(ctx.achievements.unavailable ?? []), ...(achieved.unavailable ?? [])] }
          : null,
      },
      standings: ctx.standings,
      contests: ctx.achievements?.contests ?? null,
      decided: ctx.decided, previousWins: ctx.previousWins,
      contestClosed: ctx.contestClosed,
      graceOver: ctx.graceOver,
      windows: ctx.windows,
      today: ctx.today,
      unavailable: { school: !schoolOk ? true : (outsideTerm ? 'outside-term' : false), contestResults: !ctx.contestResultsOk },
    });
    const priced = {
      ...result,
      learnerName: learner.name,
      // Gems and pearls exist this week, and its contests are paid from their recorded winners.
      awardWeek: ctx.awardWeek,
      contestClosed: ctx.contestClosed,
      today: ctx.today,
      evidence: {
        school: !schoolOk ? 'unavailable' : (outsideTerm ? 'outside-term' : 'ok'),
        rings: Array.isArray(ctx.standings) ? 'ok' : 'unavailable',
      },
      // The week's work, as School reported it — the view draws it beside the prices.
      work: { days: school.days, sectionDays: school.sectionDays, week: school.week, units: school.units, debriefs: school.debriefs, rings, medallions: weeklyMedallions(ctx.achievements?.contests, learner.id) },
    };
    // Keep the provider's stable certification keys off every preview response.
    const activity = 'piano-certifications';
    if (!ctx.achievements?.unavailable?.includes(activity) && !achieved.unavailable?.includes(activity)) {
      Object.defineProperty(priced, 'certifications', { value: achieved.milestones?.[activity] });
    }
    return priced;
  }
}

export default EarningsPreviewService;
