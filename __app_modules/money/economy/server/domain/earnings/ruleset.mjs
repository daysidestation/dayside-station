import { defaultGemRules } from '../../../portable/gemRegistry.mjs';
import { defaultDraw, validDraw } from '../../../portable/gemPrizes.mjs';
import { schoolActivities, goals, dailySilver } from '../../../portable/schoolRewards.mjs';
/**
 * Earn rules: what the household pays in silver (and gems and pearls) for which evidence.
 * Pure — validation, defaults and per-learner resolution; no I/O, no clock.
 *
 * Vocabulary: ops:docs/superpowers/plans/2026-09-14-household-economy-taxonomy.md §5.
 * Design: ops:docs/_wip/audits/2026-09-26-school-economy-earnings-preview.md.
 *
 * Fourteen kinds, one per earning trigger (scope × period):
 *   unit            each served unit matching the selector        School × Unit
 *   school-activity one completed program instance each day, or standalone subject work
 *   section-day     each day the matched section was served        School × Day, one subject
 *   section-week    every obligated day that week served           School × Week, one subject
 *   day-met         each term-grid day `met`                       School × Day
 *   week-met        the week row `met`                             School × Week
 *   ring-threshold  `rate` silver per N rings + each threshold crossed (award week) Fitness × Week (absolute)
 *   ring-contest    most rings in the roster at award-week close   Fitness × Week (relative)
 *   ring-days       at least `min` rings on at least `days` study days of the award week  Fitness × Week (absolute)
 *   activity-days   the named activity done on at least `days` study days of the school week   Any × Week (absolute)
 *   activity-contest the best score in the roster for the named activity that week   Any × Week (relative)
 *   milestone       one per new achievement of the named activity that week, up to `cap`   Any × Milestone
 *   activity-variety at least `count` (2 to 10, default 4) different things done in the school week   Any × Week (absolute)
 *
 * The `activity-*` / `milestone` kinds read `match.activity` from the
 * achievement evidence (ops:docs/superpowers/specs/2026-11-04-achievement-gems-design.md):
 *   activity-days    piano-practice | card-goal | story-read
 *   activity-contest race | ring-improved | reflex-streak | glider-score | invaders-score | chess-level | checkers-level
 *                    | connect-four-level | tiles-2048-score | medallions-bronze | medallions-silver | medallions-gold | tetris-score
 *                    | space-invaders-score | hero-score | side-scroller-score | flashcards-score
 *   milestone        race-pb | glider-act | glider-bells | board-game-level | piano-rung | piano-piece
 *                    | piano-polish-gem | piano-polish-diamond | piano-whole-piece | perfect-sheet | cards-mastered | book-finished | rings-lifetime
 *   activity-variety game-variety | piano-certifications (default 5)
 *   debrief-day     each day's after-school debrief, by criterion  School × Day (completed | substantive | quiz-passed | teachable)
 *   debrief-week    every owed debrief done (late counts) or excused  School × Week
 *
 * A rule that pays twice is two rules: there is no `bonus`.
 *
 * GEMS AND PEARLS. The document may carry `awardsFrom: 'YYYY-MM-DD'`, the
 * Monday from which a gem is a weekly contest prize and a pearl an individual
 * weekly standard. Every rule still in force on or after it is held to
 * `validateAwards`; rules that ended before it stay in the file unchanged, so
 * old weeks price as they did. One that pays a gem or a pearl must also start
 * on or after it: an old rule edited in place would pay weeks already settled.
 * Without `awardsFrom` none of that applies, and a pearl is worth nothing.
 *
 * A contest's `tie` is `all | split | none` for every currency, or a map per
 * currency (`{silver: all, gems: split}`; one left out is `all`). Read it with
 * `tieOf`, never directly.
 *
 * Award metadata supplies a stable category, a label and a group.
 * Gem colors and prices come from the dated household draw.
 */
import { quantize } from "../coins.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';
import { CURRENCIES } from '../entities/Transaction.mjs';

export { CURRENCIES };
export const RULE_KINDS = Object.freeze(['unit', 'school-activity', 'section-day', 'section-week', 'day-met', 'week-met', 'ring-threshold', 'ring-contest', 'debrief-day', 'debrief-week', 'ring-days', 'activity-days', 'activity-contest', 'milestone', 'activity-variety']);
/** What each achievement kind may name in `match.activity`. */
export const ACTIVITIES = Object.freeze({
  'activity-days': Object.freeze(['piano-practice', 'card-goal', 'story-read']),
  'activity-contest': Object.freeze([
    'race', 'ring-improved', 'reflex-streak', 'glider-score', 'invaders-score', 'chess-level', 'checkers-level', 'connect-four-level',
    'tiles-2048-score', 'medallions-bronze', 'medallions-silver', 'medallions-gold', 'tetris-score', 'space-invaders-score', 'hero-score',
    'side-scroller-score', 'flashcards-score',
  ]),
  milestone: Object.freeze(['race-pb', 'glider-act', 'glider-bells', 'board-game-level', 'piano-rung', 'piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece', 'perfect-sheet', 'cards-mastered', 'book-finished', 'rings-lifetime']),
  'activity-variety': Object.freeze(['game-variety', 'piano-certifications']),
});
const DEBRIEF_CRITERIA = ['completed', 'substantive', 'quiz-passed', 'teachable'];
const SECTION_KINDS = new Set(['school-activity', 'section-day', 'section-week']);
/** The kinds one winner (or a tie) takes: the only ones that pay a gem from `awardsFrom` on. */
export const CONTEST_KINDS = new Set(['ring-contest', 'activity-contest']);
/** The non-contest kinds that pay at most once a week, so may pay a pearl (a milestone only with `cap.count: 1`). */
const WEEKLY_KINDS = new Set(['section-week', 'week-met', 'debrief-week', 'ring-days', 'activity-days', 'activity-variety', 'milestone']);
const TIES = new Set(['all', 'split', 'none']);
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MULTIPLIER = 10;

// Versioned starting rates for households without saved rules.
const firstWeek = '2026-12-28';
export const DEFAULT_RULESET = Object.freeze({
  revision: 0, currency: 'silver', users: {}, awardsFrom: firstWeek, weeklyGoldFrom: firstWeek,
  gemLimits: [{ from: firstWeek, maxPerUser: null, cooldownWeeks: 1, requireTwo: false, draw: defaultDraw }],
  rules: [
    ...schoolActivities(),
    { id: 'worksheet-done', label: 'Worksheet', kind: 'unit', reward: 1 },
    { id: 'scripture-week', label: 'Scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 },
    { id: 'green-day', label: 'Green day', kind: 'day-met', reward: dailySilver['green-day'] },
    ...['completed', 'substantive', 'teachable'].map(criterion => ({
      id: 'debrief-' + criterion, label: 'Debrief (' + criterion + ')', kind: 'debrief-day',
      match: { criterion }, reward: criterion === 'completed' ? dailySilver['debrief-done'] : 1,
    })),
    { id: 'rings', label: 'Rings', kind: 'ring-threshold', rate: { rings: 100, silver: 1 }, thresholds: [{ at: 250, reward: { silver: 2 } }, { at: 500, reward: { silver: 3 } }, { at: 1000, reward: { silver: 5 } }] },
    ...defaultGemRules(firstWeek),
    ...goals.map(([category, label, kind, activity, group, { silver = 0, ...criteria } = {}]) => ({
      id: 'pearl-' + category, label, kind, match: activity ? { activity } : {},
      effective: { from: firstWeek }, award: { category, label, group },
      reward: { silver: dailySilver['pearl-' + category] ?? silver, pearls: 1 },
      ...(kind === 'milestone' ? { cap: { count: 1 } } : criteria),
    })),
    ...['race-pb', 'glider-act', 'glider-bells', 'board-game-level', 'piano-rung', 'piano-piece', 'piano-polish-gem', 'piano-polish-diamond'].map(activity => ({
      id: 'trophy-' + activity, label: activity.replaceAll('-', ' '), kind: 'milestone',
      match: { activity }, reward: 0, effective: { from: firstWeek },
    })),
  ],
});

function fail(message, field) {
  throw new ValidationError(message, { code: 'INVALID_EARN_RULES', field });
}

function nonNegativeInt(value, field) {
  if (!Number.isInteger(value) || value < 0 || value > 10000) fail(`${field} must be a whole number from 0 to 10000`, field);
  return value;
}

/**
 * `2` or `{silver: 2, gems: 1}` → `{silver, gems, pearls?}`, with optional fractional pearls.
 * `pearls` is named only when paid: a saved file with none stays readable by
 * code from before pearls. Read it as `reward.pearls ?? 0`.
 */
export function normalizeReward(reward, field = 'reward') {
  if (typeof reward === 'number') return { silver: nonNegativeInt(reward, field), gems: 0 };
  if (!reward || typeof reward !== 'object' || Array.isArray(reward)) fail(`${field} must be a number or {silver, gems, pearls}`, field);
  for (const key of Object.keys(reward)) {
    if (!CURRENCIES.includes(key)) fail(`${field} has an unknown currency "${key}"`, field);
    // Gold is minted only by the week close, never by a rule.
    if (key === 'gold') fail(`${field} cannot pay gold: rules pay silver, gems and pearls`, field);
  }
  const pearls = reward.pearls ?? 0;
  if (!Number.isFinite(pearls) || pearls < 0 || quantize('pearls', pearls) !== pearls) {
    fail(`${field}.pearls must be nonnegative with at most six decimal places`, `${field}.pearls`);
  }
  return {
    silver: nonNegativeInt(reward.silver ?? 0, `${field}.silver`),
    gems: nonNegativeInt(reward.gems ?? 0, `${field}.gems`),
    ...(pearls ? { pearls } : {}),
  };
}

/** `'split'` for every currency, or `{silver: 'all', gems: 'split'}` per currency. */
function normalizeTie(tie, field) {
  if (tie == null) return 'all';
  if (typeof tie !== 'object' || Array.isArray(tie)) {
    if (!TIES.has(tie)) fail(`${field} must be all, split or none`, field);
    return tie;
  }
  for (const [currency, mode] of Object.entries(tie)) {
    if (!CURRENCIES.includes(currency)) fail(`${field} has an unknown currency "${currency}"`, field);
    if (!TIES.has(mode)) fail(`${field}.${currency} must be all, split or none`, `${field}.${currency}`);
  }
  return { ...tie };
}

/** Whether the week starting `monday` is an award week: on or after the ruleset's `awardsFrom`. */
export const isAwardWeek = (ruleset, monday) => Boolean(ruleset?.awardsFrom && monday && monday >= ruleset.awardsFrom);

/** How a contest rule settles a tie in one currency: `all`, `split` or `none`. */
export const tieOf = (rule, currency) => (typeof rule.tie === 'string' ? rule.tie : rule.tie?.[currency]) ?? 'all';

/** Whether a rule is in force on or after `awardsFrom`, so its gems and pearls follow the new model. */
export const isAwardRule = (rule, awardsFrom) => Boolean(awardsFrom) && !(rule.effective?.to && rule.effective.to < awardsFrom);

/**
 * The silver penalty for school work made up later in the week (School
 * makeup, taxonomy D14), charged once per made-up day a line relies on:
 * `{percent: P}` takes P% of what that day was worth to the line (a per-day
 * rule: that day's pay; a weekly rule: the week's silver), `{silver: N}`
 * takes N silver. Never below zero; gems are never taken, so a made-up Green
 * Week keeps its Pearl. `null` is no penalty.
 */
export function normalizeMakeupPenalty(raw, field = 'makeup') {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) fail(`${field} must be {percent} or {silver}`, field);
  const keys = Object.keys(raw);
  if (keys.length !== 1 || !['percent', 'silver'].includes(keys[0])) fail(`${field} must name exactly one of percent or silver`, field);
  if (keys[0] === 'percent') {
    const p = raw.percent;
    if (!Number.isInteger(p) || p < 0 || p > 100) fail(`${field}.percent must be a whole number from 0 to 100`, `${field}.percent`);
    return { percent: p };
  }
  return { silver: nonNegativeInt(raw.silver, `${field}.silver`) };
}

/** `{rings: N, silver: M}` — M silver per whole N rings. */
function normalizeRate(rate, field) {
  if (rate == null) return { rings: 1, silver: 0 };
  if (typeof rate !== 'object' || Array.isArray(rate)) fail(`${field} must be {rings, silver}`, field);
  if (!Number.isInteger(rate.rings) || rate.rings <= 0) fail(`${field}.rings must be a positive whole number`, field);
  return { rings: rate.rings, silver: nonNegativeInt(rate.silver ?? 0, `${field}.silver`) };
}

function normalizeThresholds(list, field) {
  if (list == null) return [];
  if (!Array.isArray(list)) fail(`${field} must be a list`, field);
  const out = list.map((t, i) => {
    if (!Number.isInteger(t?.at) || t.at <= 0) fail(`${field}[${i}] threshold "at" must be a positive whole number`, field);
    return { at: t.at, reward: normalizeReward(t.reward, `${field}[${i}].reward`) };
  }).sort((a, b) => a.at - b.at);
  if (new Set(out.map((t) => t.at)).size !== out.length) fail(`${field} has a repeated threshold`, field);
  return out;
}

function normalizeMatch(match, field) {
  if (match == null) return {};
  if (typeof match !== 'object' || Array.isArray(match)) fail(`${field} must be an object`, field);
  const out = {};
  for (const key of ['subject', 'courseId', 'unitId']) {
    if (match[key] == null) continue;
    if (typeof match[key] !== 'string' || !match[key]) fail(`${field}.${key} must be a string`, field);
    out[key] = match[key];
  }
  if (match.activity != null) {
    if (typeof match.activity !== 'string' || !ID.test(match.activity)) fail(`${field}.activity must be a slug`, field);
    out.activity = match.activity;
  }
  if (match.criterion != null) {
    if (typeof match.criterion !== 'string' || !match.criterion) fail(`${field}.criterion must be a string`, field);
    out.criterion = match.criterion;
  }
  return out;
}

/** YAML reads an unquoted date as a Date: that is its UTC day. Anything else is left as it is. */
const dayText = (day) => (day instanceof Date && !Number.isNaN(day.getTime()) ? day.toISOString().slice(0, 10) : day);

/** The weekday (0 Sunday, 1 Monday…) of a real `YYYY-MM-DD`; null when there is no such day. */
function weekdayOf(day) {
  const date = typeof day === 'string' && DAY.test(day) ? new Date(`${day}T00:00:00.000Z`) : null;
  return date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? date.getUTCDay() : null;
}

function normalizeEffective(effective, field) {
  if (effective == null) return null;
  const out = {};
  for (const key of ['from', 'to']) {
    if (effective[key] == null) continue;
    const day = dayText(effective[key]);
    if (!DAY.test(day)) fail(`${field}.${key} must be YYYY-MM-DD`, field);
    out[key] = day;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * `{category?, label?, group?}` — the rule's row on the Rewards Board.
 * `group` is the board section the row sits under (`move`, `games`, `school`,
 * or any slug).
 */
function normalizeAward(award, field, ruleId) {
  if (award == null) return null;
  if (typeof award !== 'object' || Array.isArray(award)) fail(`${field} must be {category, label, group}`, field);
  const out = {};
  if (award.category != null) {
    if (typeof award.category !== 'string' || !ID.test(award.category)) fail(`${field}.category must be a lowercase slug`, `${field}.category`);
    out.category = award.category;
  }
  if (award.group != null) {
    if (typeof award.group !== 'string' || !ID.test(award.group)) fail(`${field}.group must be a lowercase slug`, `${field}.group`);
    out.group = award.group;
  }
  if (award.label != null) {
    if (typeof award.label !== 'string' || !award.label.trim()) fail(`${field}.label must be a string`, `${field}.label`);
    out.label = award.label.trim();
  }
  if (award.color != null) fail(`rule "${ruleId}": ${field}.color is not allowed — the weekly draw sets the color`, `${field}.color`);
  return Object.keys(out).length ? out : null;
}

function normalizeRule(rule, i) {
  const field = `rules[${i}]`;
  if (!rule || typeof rule !== 'object') fail(`${field} must be an object`, field);
  if (!ID.test(rule.id ?? '')) fail(`${field}.id must be a lowercase slug`, `${field}.id`);
  if (!RULE_KINDS.includes(rule.kind)) fail(`${field}.kind must be one of ${RULE_KINDS.join(', ')}`, `${field}.kind`);
  const match = normalizeMatch(rule.match, `${field}.match`);
  if (SECTION_KINDS.has(rule.kind) && !match.subject) fail(`${field} (${rule.kind}) needs match.subject`, `${field}.match`);
  if (rule.kind === 'debrief-day' && !DEBRIEF_CRITERIA.includes(match.criterion)) {
    fail(`${field}.match.criterion must be one of ${DEBRIEF_CRITERIA.join(', ')}`, `${field}.match.criterion`);
  }
  const out = {
    id: rule.id,
    label: typeof rule.label === 'string' && rule.label.trim() ? rule.label.trim() : rule.id,
    kind: rule.kind,
    match,
    reward: rule.kind === 'ring-threshold' && rule.reward == null ? normalizeReward(0) : normalizeReward(rule.reward, `${field}.reward`),
  };
  if (rule.requiresApproval !== undefined && typeof rule.requiresApproval !== 'boolean') {
    fail('Sign-off must be on or off', field + '.requiresApproval');
  }
  if (rule.requiresApproval) {
    if (!out.reward.gems && !out.reward.pearls) fail('Sign-off needs a Gem or Pearl', field + '.requiresApproval');
    out.requiresApproval = true;
  }
  const effective = normalizeEffective(rule.effective, `${field}.effective`);
  if (effective) out.effective = effective;
  const award = normalizeAward(rule.award, `${field}.award`, rule.id);
  if (award) out.award = award;
  // A rule's own makeup penalty replaces the household one (`{percent: 0}`
  // exempts the rule).
  if (rule.makeup != null) out.makeup = normalizeMakeupPenalty(rule.makeup, `${field}.makeup`);
  if (rule.kind === 'ring-threshold') {
    out.rate = normalizeRate(rule.rate, `${field}.rate`);
    out.thresholds = normalizeThresholds(rule.thresholds, `${field}.thresholds`);
  }
  if (CONTEST_KINDS.has(rule.kind)) out.tie = normalizeTie(rule.tie, `${field}.tie`);
  if (ACTIVITIES[rule.kind]) {
    if (!ACTIVITIES[rule.kind].includes(match.activity)) {
      fail(`${field}.match.activity must be one of ${ACTIVITIES[rule.kind].join(', ')}`, `${field}.match.activity`);
    }
  }
  if (rule.kind === 'activity-days') {
    const days = rule.days ?? 4;
    if (!Number.isInteger(days) || days < 1 || days > 7) fail(`${field}.days must be a whole number from 1 to 7`, `${field}.days`);
    out.days = days;
  }
  if (rule.kind === 'activity-variety') {
    const count = rule.count ?? (match.activity === 'piano-certifications' ? 5 : 4);
    if (!Number.isInteger(count) || count < 2 || count > 10) fail(`${field}.count must be a whole number from 2 to 10`, `${field}.count`);
    out.count = count;
  }
  if (rule.kind === 'milestone' && rule.cap != null) {
    const count = rule.cap?.count;
    if (!Number.isInteger(count) || count < 1 || count > 50) fail(`${field}.cap.count must be a whole number from 1 to 50`, `${field}.cap`);
    out.cap = { per: 'week', count };
  }
  if (rule.kind === 'ring-days') {
    const days = rule.days ?? 5;
    if (!Number.isInteger(days) || days < 1 || days > 7) fail(`${field}.days must be a whole number from 1 to 7`, `${field}.days`);
    const min = rule.min ?? 1;
    if (!Number.isInteger(min) || min < 1 || min > 10000) fail(`${field}.min must be a whole number from 1 to 10000`, `${field}.min`);
    out.days = days;
    out.min = min;
  }
  return out;
}

function normalizeUsers(users, ruleIds) {
  if (users == null) return {};
  if (typeof users !== 'object' || Array.isArray(users)) fail('users must be an object keyed by learner', 'users');
  const out = {};
  for (const [learnerId, entry] of Object.entries(users)) {
    const field = `users.${learnerId}`;
    if (!entry || typeof entry !== 'object') fail(`${field} must be an object`, field);
    const user = {};
    if (entry.multiplier != null) {
      if (typeof entry.multiplier !== 'number' || !(entry.multiplier > 0) || entry.multiplier > MAX_MULTIPLIER) {
        fail(`${field}.multiplier must be above 0 and at most ${MAX_MULTIPLIER}`, `${field}.multiplier`);
      }
      user.multiplier = entry.multiplier;
    }
    const rules = {};
    for (const [ruleId, override] of Object.entries(entry.rules ?? {})) {
      if (!ruleIds.has(ruleId)) fail(`${field}.rules names an unknown rule "${ruleId}"`, `${field}.rules`);
      const o = {};
      if (override?.reward != null) o.reward = normalizeReward(override.reward, `${field}.rules.${ruleId}.reward`);
      if (override?.rate != null) o.rate = normalizeRate(override.rate, `${field}.rules.${ruleId}.rate`);
      if (override?.thresholds != null) o.thresholds = normalizeThresholds(override.thresholds, `${field}.rules.${ruleId}.thresholds`);
      // Only `true` is an override; `disabled: false` IS the household rule.
      if (override?.disabled === true) o.disabled = true;
      if (Object.keys(o).length) rules[ruleId] = o;
    }
    if (Object.keys(rules).length) user.rules = rules;
    // A learner with nothing left to override is not kept as an empty entry.
    if (Object.keys(user).length) out[learnerId] = user;
  }
  return out;
}

/** `awardsFrom`: a real `YYYY-MM-DD` that is a Monday, or null. */
function normalizeAwardsFrom(raw) {
  if (raw == null) return null;
  const day = dayText(raw);
  const weekday = weekdayOf(day);
  if (weekday == null) fail('awardsFrom must be a real date, YYYY-MM-DD', 'awardsFrom');
  if (weekday !== 1) fail('awardsFrom must be a Monday', 'awardsFrom');
  return day;
}

/** What one reward (the rule's own, or a learner's) may pay in gems and pearls. */
function checkAwardReward(rule, reward, field) {
  const name = `rule "${rule.id}": ${field}`;
  const contest = CONTEST_KINDS.has(rule.kind);
  if (reward.gems > 0) {
    if (!contest) fail(`${name} cannot pay a gem: only a contest pays gems${WEEKLY_KINDS.has(rule.kind) ? '; use a pearl' : ''}`, `${field}.gems`);
    if (reward.gems > 1) fail(`${name}.gems must be at most 1: a contest has one gem`, `${field}.gems`);
    if (tieOf(rule, 'gems') !== 'split') fail(`${name} pays a gem, so leaders who tie share it: set the gem tie to split`, `${field}.gems`);
  }
  if (reward.pearls > 0) {
    if (contest) fail(`${name} cannot pay a pearl: a contest pays a gem`, `${field}.pearls`);
    if (!WEEKLY_KINDS.has(rule.kind)) fail(`${name} cannot pay a pearl: a ${rule.kind} rule can pay more than once a week`, `${field}.pearls`);
    if (reward.pearls > 1) fail(`${name}.pearls must be at most 1`, `${field}.pearls`);
    if (rule.kind === 'milestone' && rule.cap?.count !== 1) fail(`${name} pays a pearl, so it pays once a week: set cap.count to 1`, `${field}.pearls`);
  }
}

/**
 * A rule still in force needs real dates in order (a rule that has ended, or
 * a file without `awardsFrom`, is read as it always was). One that pays a gem
 * or a pearl also names its start, a Monday on or after `awardsFrom` (it must
 * never pay a week settled before), and ends on a Sunday if it ends: a week is
 * priced whole, so two rules meeting inside one would both pay it.
 */
function checkAwardDates(rule, pays, field, awardsFrom) {
  const { from, to } = rule.effective ?? {};
  for (const [key, day] of [['from', from], ['to', to]]) {
    if (day && weekdayOf(day) == null) fail(`rule "${rule.id}": ${field}.${key} must be a real date, not ${day}`, `${field}.${key}`);
  }
  if (pays && !(from >= awardsFrom && weekdayOf(from) === 1)) {
    fail(`rule "${rule.id}" pays a gem or a pearl, so ${field}.from must be a Monday on or after ${awardsFrom}: end the old rule the Sunday before and add a new one`, `${field}.from`);
  }
  if (pays && to && weekdayOf(to) !== 0) fail(`rule "${rule.id}" pays a gem or a pearl, so ${field}.to must be a Sunday`, `${field}.to`);
  if (from && to && from > to) fail(`rule "${rule.id}": ${field}.from must not be after ${field}.to`, field);
}

/** Whether two rules are both in force on some day on or after `awardsFrom`. */
function awardsOverlap(a, b, awardsFrom) {
  const start = [awardsFrom, a.effective?.from, b.effective?.from].filter(Boolean).sort().at(-1);
  return [a, b].every((r) => !r.effective?.to || r.effective.to >= start);
}

/** The contest a gem is the prize of: one a week, whichever rule pays it. */
export const contestOf = (rule) => (rule.kind === 'ring-contest' ? rule.kind : `${rule.kind}:${rule.match.activity}`);

/**
 * The contest whose gem this rule pays, to anyone (a learner's own reward
 * counts), else null: a silver-only contest rule is no claim on the gem.
 */
export function gemContestOf(ruleset, rule) {
  if (!CONTEST_KINDS.has(rule.kind)) return null;
  const rewards = [ruleset.rules.find((r) => r.id === rule.id)?.reward, ...Object.values(ruleset.users ?? {}).map((u) => u?.rules?.[rule.id]?.reward)];
  return rewards.some((reward) => reward?.gems > 0) ? contestOf(rule) : null;
}

/**
 * The gem and pearl rules, for every rule in force on or after `awardsFrom`:
 * a gem is a contest's one prize, split on a tie; a pearl is a non-contest
 * rule's, at most one a week; a ring threshold pays neither; and each rule
 * that pays one has a `award.category` of its own. No two rules pay a gem for
 * the same contest. A successor may take over a category or a contest from the
 * Monday after the first rule ends. A learner's own reward or thresholds are
 * held to the same.
 */
function validateAwards(rules, users, awardsFrom) {
  if (!awardsFrom) return;
  const awards = []; // the rules that pay a gem or a pearl, so far
  rules.forEach((rule, i) => {
    if (!isAwardRule(rule, awardsFrom)) {
      // It ends before `awardsFrom` yet starts after it: dates the wrong way round, not an old rule.
      if (rule.effective.from >= awardsFrom) checkAwardDates(rule, false, `rules[${i}].effective`, awardsFrom);
      return;
    }
    const variants = [
      { ...rule, field: `rules[${i}]` },
      ...Object.entries(users).filter(([, u]) => u.rules?.[rule.id])
        .map(([learnerId, u]) => ({ ...u.rules[rule.id], field: `users.${learnerId}.rules.${rule.id}` })),
    ];
    let pays = false;
    let paysGem = false;
    for (const { reward, thresholds = [], field } of variants) {
      if (thresholds.some((t) => t.reward.gems > 0 || t.reward.pearls > 0)) {
        fail(`rule "${rule.id}": ${field}.thresholds pay silver only, never a gem or a pearl`, `${field}.thresholds`);
      }
      if (!reward) continue;
      checkAwardReward(rule, reward, `${field}.reward`);
      if (reward.gems > 0) paysGem = true;
      if (reward.gems > 0 || reward.pearls > 0) pays = true;
    }
    checkAwardDates(rule, pays, `rules[${i}].effective`, awardsFrom);
    if (!pays) return;
    const category = rule.award?.category;
    if (!category) fail(`rule "${rule.id}" pays a gem or a pearl, so it needs an award.category`, `rules[${i}].award.category`);
    const contest = paysGem ? contestOf(rule) : null;
    for (const other of awards) {
      if (!awardsOverlap(other.rule, rule, awardsFrom)) continue;
      const both = `rules "${other.rule.id}" and "${rule.id}"`;
      if (rule.match.activity === 'piano-certifications' && other.rule.match.activity === rule.match.activity) {
        fail(`${both} both pay for piano certifications in the same week`, `rules[${i}]`);
      }
      if (contest && other.contest === contest) fail(`${both} both pay a gem for the same contest (${contest}): end one before the other starts`, `rules[${i}]`);
      if (other.rule.award.category === category) fail(`${both} share the award.category "${category}": give each its own`, `rules[${i}].award.category`);
    }
    awards.push({ rule, contest });
  });
}

/**
 * Validate and normalize a ruleset document. Throws ValidationError naming the field.
 * @returns {{revision:number, revisedAt:string|null, revisedBy:string|null, currency:'silver', makeup?:object|null, awardsFrom?:string, rules:object[], users:object}}
 */
export function validateRuleset(doc) {
  if (!doc || typeof doc !== 'object') fail('earn rules must be an object', null);
  if (!Array.isArray(doc.rules)) fail('rules must be a list', 'rules');
  const rules = doc.rules.map(normalizeRule);
  const ids = new Set();
  for (const rule of rules) {
    if (ids.has(rule.id)) fail(`duplicate rule id "${rule.id}"`, 'rules');
    ids.add(rule.id);
  }
  const users = normalizeUsers(doc.users, ids);
  const awardsFrom = normalizeAwardsFrom(doc.awardsFrom);
  validateAwards(rules, users, awardsFrom);
  const effectiveFrom = dayText(doc.effectiveFrom);
  if (effectiveFrom != null && weekdayOf(effectiveFrom) !== 1) fail('Publication requires a Monday', 'effectiveFrom');
  const weeklyGoldFrom = dayText(doc.weeklyGoldFrom);
  if (weeklyGoldFrom != null && (!awardsFrom || weeklyGoldFrom < awardsFrom || weekdayOf(weeklyGoldFrom) !== 1)) {
    fail('Weekly Gold must start on an award Monday', 'weeklyGoldFrom');
  }
  const limits = doc.gemLimits ?? [];
  if (!Array.isArray(limits)) fail('gemLimits must be a list', 'gemLimits');
  const gemLimits = limits.map(entry => ({
    ...(entry?.draw !== undefined ? { draw: entry.draw } : {}),
    from: dayText(entry?.from), maxPerUser: entry?.maxPerUser ?? null,
    cooldownWeeks: entry?.cooldownWeeks ?? 0, requireTwo: entry?.requireTwo ?? false,
  }));
  let last = '';
  for (const entry of gemLimits) {
    if (!awardsFrom || typeof entry?.from !== 'string' || weekdayOf(entry.from) !== 1 || entry.from < awardsFrom || entry.from <= last) {
      fail('Gem limits must start on successive dated Mondays within award weeks', 'gemLimits');
    }
    if (entry.maxPerUser !== null && (!Number.isSafeInteger(entry.maxPerUser) || entry.maxPerUser < 1)) {
      fail('Weekly Gem limit must be a positive whole number or null for unlimited', 'gemLimits');
    }
    if (!Number.isInteger(entry.cooldownWeeks) || entry.cooldownWeeks < 0 || entry.cooldownWeeks > 4) {
      fail('Gem cooldown must be 0 (off) or 1 to 4 weeks', 'gemLimits');
    }
    if (typeof entry.requireTwo !== 'boolean') fail('requireTwo must be true or false', 'gemLimits');
    if (entry.draw !== undefined && !validDraw(entry.draw)) fail('Invalid Gem rotation, values or weights', 'gemLimits');
    last = entry.from;
  }
  return {
    revision: Number.isInteger(doc.revision) && doc.revision >= 0 ? doc.revision : 0,
    ...(effectiveFrom ? { effectiveFrom } : {}),
    revisedAt: doc.revisedAt ?? null,
    revisedBy: doc.revisedBy ?? null,
    currency: 'silver',
    // Household-wide makeup penalty; see `normalizeMakeupPenalty`.
    ...(doc.makeup != null ? { makeup: normalizeMakeupPenalty(doc.makeup, 'makeup') } : {}),
    // The Monday gems and pearls start; see the header.
    ...(awardsFrom ? { awardsFrom } : {}),
    ...(weeklyGoldFrom ? { weeklyGoldFrom } : {}),
    ...(gemLimits.length ? { gemLimits } : {}),
    rules,
    users,
  };
}

/**
 * The rules as they apply to one learner: household rule + that learner's
 * override, with the learner's multiplier. Most specific wins.
 */
export function resolveRules(ruleset, learnerId) {
  const user = ruleset.users?.[learnerId] ?? {};
  const multiplier = user.multiplier ?? 1;
  return ruleset.rules.map((rule) => {
    const o = user.rules?.[rule.id] ?? {};
    return {
      ...rule,
      ...(o.reward ? { reward: o.reward } : {}),
      ...(o.rate ? { rate: o.rate } : {}),
      ...(o.thresholds ? { thresholds: o.thresholds } : {}),
      multiplier,
      disabled: o.disabled === true,
      overridden: Object.keys(o).length > 0,
    };
  });
}

/**
 * Set (or clear, with `null`) one learner's override. Pure: returns a new,
 * validated ruleset; the caller stores it as the next revision.
 * @param {object} patch - `{multiplier?, rules?: {<ruleId>: {reward?, rate?, thresholds?, disabled?}|null}}`
 */
export function withUserOverride(ruleset, learnerId, patch) {
  if (!learnerId || typeof learnerId !== 'string') fail('learnerId is required', 'learnerId');
  const current = ruleset.users?.[learnerId] ?? {};
  const next = { ...current, rules: { ...(current.rules ?? {}) } };
  if (patch && 'multiplier' in patch) {
    if (patch.multiplier == null || patch.multiplier === 1) delete next.multiplier;
    else next.multiplier = patch.multiplier;
  }
  for (const [ruleId, override] of Object.entries(patch?.rules ?? {})) {
    if (override == null) delete next.rules[ruleId];
    else next.rules[ruleId] = { ...(next.rules[ruleId] ?? {}), ...override };
  }
  if (!Object.keys(next.rules).length) delete next.rules;
  const users = { ...ruleset.users };
  if (Object.keys(next).length) users[learnerId] = next; else delete users[learnerId];
  return validateRuleset({ ...ruleset, users });
}
