/**
 * What a learner's week earns under the household's earn rules. Pure and
 * deterministic: facts in, priced lines out. Nothing here reads a clock or a
 * file; the caller windows the facts (school week Mon–Sun, ring award week
 * Mon 04:00 → Sat 12:00) and says whether the ring contest has closed.
 *
 * A line's status is one of:
 *   earned        the evidence pays (amount > 0)
 *   none          the evidence is complete and does not pay
 *   pending       the period is still open (a week under way, the contest before its close)
 *   indeterminate evidence is missing or faulted — never shown as "earned nothing" (H9)
 *   disabled      the rule is switched off for this learner
 *
 * Every line carries `ref` — learner + rule + period + timeliness — the
 * idempotency key a future payout uses. The rules revision is recorded on the
 * line (`priced`), never in the ref, so a rate edit cannot pay a week twice.
 *
 * Every amount is `{silver, gems, pearls}`. A multiplier and a makeup penalty
 * change silver only. Weeks from the ruleset's `awardsFrom` on are AWARD WEEKS:
 * only there do tied leaders jointly hold one intact Gem, personal goals earn
 * Pearls, and recorded winners take precedence over standings.
 */
import { goalFromLine } from './rewards.mjs';
import { certificationGoal } from '../../../portable/schoolRewards.mjs';
import { validateRuleset, resolveRules, tieOf, isAwardWeek, CONTEST_KINDS, gemContestOf } from "./ruleset.mjs";
import { weeklyDraw, awardContests } from './weeklyDraw.mjs';
import { shareOf, sumCoins } from "../coins.mjs";

const ZERO = Object.freeze({ silver: 0, gems: 0, pearls: 0 });
const SCHOOL_KINDS = new Set(['unit', 'school-activity', 'section-day', 'section-week', 'day-met', 'week-met', 'debrief-day', 'debrief-week']);

/** The payout idempotency key. `timeliness` is reserved for makeup work (D14). */
export function earningRef({ learnerId, ruleId, period, timeliness = 'on-time' }) {
  return `earn:${learnerId}:${ruleId}:${period}:${timeliness}`;
}

const inEffect = (effective, day) => !effective
  || ((!effective.from || day >= effective.from) && (!effective.to || day <= effective.to));

const overlaps = (effective, window) => !effective || !window
  || ((!effective.from || effective.from <= window.to) && (!effective.to || effective.to >= window.from));

const matchesUnit = (match, unit) => (!match.subject || unit.subject === match.subject)
  && (!match.courseId || unit.courseId === match.courseId)
  && (!match.unitId || String(unit.unitId ?? '').startsWith(match.unitId));

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);

const byDay = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0);

function price(rule, count) {
  return {
    silver: Math.round(count * rule.reward.silver * rule.multiplier),
    gems: count * rule.reward.gems,
    pearls: count * (rule.reward.pearls ?? 0),
  };
}

const paid = (amount) => amount.silver > 0 || amount.gems > 0 || amount.pearls > 0;

/**
 * MAKEUP PENALTY (School makeup, taxonomy D14). Work made up later in the
 * week still counts (the day reads served/met, Green Week is kept), but each
 * made-up day an earned line relies on costs silver, as configured on the
 * rule or household-wide (`earn-rules.yml → makeup`, `normalizeMakeupPenalty`).
 *
 *   per-day lines (section-day, day-met): P% of that day's pay, or N silver
 *   weekly lines (section-week, week-met): P% of the week's silver, or N
 *   silver, once per made-up day
 *
 * Never below zero, never takes gems or pearls. The line keeps its ref, so a payout
 * already made for it is not re-made; the deduction lands before settlement.
 */
const MAKEUP_DAY_KINDS = new Set(['school-activity', 'section-day', 'day-met']);
const MAKEUP_WEEK_KINDS = new Set(['section-week', 'week-met']);

function madeUpDays(rule, facts) {
  const inRule = (f) => inEffect(rule.effective, f.day) && f.timeliness === 'makeup';
  if (rule.kind === 'school-activity' || rule.kind === 'section-day' || rule.kind === 'section-week') {
    return facts.sectionDays.filter((f) => f.subject === rule.match.subject && f.state === 'served' && inRule(f)).map((f) => f.day);
  }
  if (rule.kind === 'day-met') return facts.days.filter((f) => f.state === 'met' && inRule(f)).map((f) => f.day);
  if (rule.kind === 'week-met') return facts.days.filter((f) => f.state === 'met' && f.greenWeek !== false && inRule(f)).map((f) => f.day);
  return [];
}

function withMakeupPenalty(line, rule, penalty, facts) {
  if (!penalty || line.status !== 'earned' || !(MAKEUP_DAY_KINDS.has(rule.kind) || MAKEUP_WEEK_KINDS.has(rule.kind))) return line;
  const days = [...new Set(madeUpDays(rule, facts))].sort();
  if (!days.length) return line;
  const unit = MAKEUP_DAY_KINDS.has(rule.kind) ? price(rule, 1).silver : line.amount.silver;
  const perDay = penalty.percent != null ? Math.round((unit * penalty.percent) / 100) : penalty.silver;
  const deducted = Math.min(line.amount.silver, perDay * days.length);
  if (deducted <= 0) return { ...line, makeup: { days, deducted: 0 } };
  const note = `Made up ${days.join(', ')}: -${deducted} silver`;
  return {
    ...line,
    amount: { ...line.amount, silver: line.amount.silver - deducted },
    makeup: { days, deducted },
    note: [line.note, note].filter(Boolean).join('; '),
  };
}

// A program may finish while its subject is still open. A worksheet or
// debrief has separate evidence and cannot also earn a subject fallback.
function schoolActivity(rule, facts, ctx) {
  const done = new Map();
  const subject = rule.match.subject;
  for (const row of facts.sectionDays) {
    if (row.subject !== subject || !inEffect(rule.effective, row.day) || row.state === 'faulted') continue;
    const programs = new Set(row.programsDone ?? []);
    if (!programs.size && row.state === 'served'
        && !facts.units.some(u => u.day === row.day && u.subject === subject)
        && !(subject === 'writing' && facts.debriefs.some(d => d.day === row.day && d.state === 'completed'))) {
      programs.add(subject);
    }
    for (const key of programs) {
      if (typeof key !== 'string' || !key || key.split('::')[0] === 'school-debrief') continue;
      const ref = ctx.ref(row.day + ':' + key);
      done.set(ref, { ref, day: row.day, program: key, state: 'served' });
    }
  }
  if (!done.size) {
    const status = sectionDay(rule, facts, ctx);
    return { ...status, status: status.status === 'indeterminate' ? 'indeterminate' : 'none',
      evidence: [], count: 0, amount: ZERO };
  }
  return { status: 'earned', count: done.size, amount: price(rule, done.size), evidence: [...done.values()].sort(byDay), note: null };
}

function sectionVerdicts(rule, facts) {
  return facts.sectionDays.filter(f => f.subject === rule.match.subject && inEffect(rule.effective, f.day)).sort(byDay);
}

function sectionDay(rule, facts, ctx) {
  const matched = sectionVerdicts(rule, facts);
  const served = matched.filter((f) => f.state === 'served');
  const faulted = matched.filter((f) => f.state === 'faulted');
  // A day the grid has not worked out yet has no section rows at all, so it
  // is read off the day facts — never silently counted as "not done".
  const unknown = ctx.unknownDays(rule);
  const amount = price(rule, served.length);
  const evidence = matched.map((f) => ({ day: f.day, state: f.state, reason: f.reason ?? null, ref: ctx.ref(f.day) }));
  if (served.length) {
    const notes = [];
    if (faulted.length) notes.push(`${faulted.length} day(s) could not be checked`);
    if (unknown.length) notes.push(`${unknown.length} day(s) not worked out yet`);
    return { status: 'earned', count: served.length, amount, evidence, note: notes.join('; ') || null };
  }
  if (faulted.length || unknown.length) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'Could not check this subject' };
  return { status: 'none', count: 0, amount: ZERO, evidence, note: matched.some((f) => f.state !== 'excused') ? 'Not done this week' : 'Not on the plan this week' };
}

function sectionWeek(rule, facts, ctx) {
  const matched = sectionVerdicts(rule, facts);
  const evidence = matched.map((f) => ({ day: f.day, state: f.state, reason: f.reason ?? null }));
  if (matched.some((f) => f.state === 'faulted')) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'A day could not be checked' };
  const missed = matched.filter((f) => f.state === 'obligated');
  // Today (and later) is still open: its obligations are "still to do", not missed.
  // A missed day that can still be made up (School makeup / D14) stays open.
  const missedClosed = missed.filter((f) => !ctx.isOpen(f.day) && f.makeupOpen !== true);
  const missedOpen = missed.filter((f) => ctx.isOpen(f.day) || f.makeupOpen === true);
  const served = matched.filter((f) => f.state === 'served');
  if (!ctx.weekdaysCovered) {
    const todo = missed.map((f) => (ctx.isOpen(f.day) ? 'today' : f.day));
    return { status: 'pending', count: 0, amount: ZERO, evidence, note: missed.length ? `Still to do: ${todo.join(', ')}` : 'The week is still going' };
  }
  if (missedClosed.length) return { status: 'none', count: 0, amount: ZERO, evidence, note: `Not done: ${missedClosed.map((f) => f.day).join(', ')}` };
  // ALL SEVEN DAYS COUNT where the subject meets on the weekend (weekend
  // scripture): a Saturday that asked for it (served or owed) means Sunday
  // will too, so the coin waits for Sunday instead of paying on Saturday.
  // A weekend the subject does not meet (excused) pays on Saturday as before.
  const weekId = facts.week?.weekId ?? ctx.schoolDates?.from ?? null;
  if (weekId) {
    const saturday = addDays(weekId, 5);
    const sunday = addDays(weekId, 6);
    const weekendAsks = matched.some((f) => (f.day === saturday || f.day === sunday) && f.state !== 'excused');
    const sundayFact = matched.find((f) => f.day === sunday) ?? null;
    if (weekendAsks && ctx.isOpen(sunday) && (!sundayFact || !['served', 'excused'].includes(sundayFact.state))) {
      return { status: 'pending', count: 0, amount: ZERO, evidence, note: 'Still to do: Sunday' };
    }
  }
  if (ctx.unknownDays(rule).length) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'A day is not worked out yet' };
  if (missedOpen.length) {
    const makeupDays = missedOpen.filter((f) => !ctx.isOpen(f.day)).map((f) => f.day);
    return { status: 'pending', count: 0, amount: ZERO, evidence, note: makeupDays.length ? `Can still make up: ${makeupDays.join(', ')}` : 'Still to do today' };
  }
  if (served.length) return { status: 'earned', count: 1, amount: price(rule, 1), evidence, note: null };
  return { status: 'none', count: 0, amount: ZERO, evidence, note: matched.length && matched.every((f) => f.state === 'excused') ? 'Not on the plan this week' : (matched.length ? 'Not done this week' : 'Not on the plan this week') };
}

function dayMet(rule, facts, ctx) {
  const matched = facts.days.filter((f) => inEffect(rule.effective, f.day)).sort(byDay);
  const met = matched.filter((f) => f.state === 'met');
  const unknown = matched.filter((f) => f.state === 'unknown');
  const evidence = matched.map((f) => ({ day: f.day, state: f.state, reason: f.reason ?? null, ref: ctx.ref(f.day) }));
  if (met.length) return { status: 'earned', count: met.length, amount: price(rule, met.length), evidence, note: unknown.length ? `${unknown.length} day(s) not worked out yet` : null };
  if (unknown.length) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'Days not worked out yet' };
  return { status: 'none', count: 0, amount: ZERO, evidence, note: 'No green day yet' };
}

/**
 * How far a green week has got, as a day-count (the board draws it as a
 * segmented gem): `need` is the week's study days — Monday to Friday inside
 * the rule's dates, plus any other day the term grid has as a study day, less
 * every day it marks exempt (a holiday drops out once the grid has it; a
 * future holiday it has not reached yet still counts until then) — and `have`
 * the days that were green.
 */
function greenWeekProgress(rule, facts, ctx) {
  const from = facts.week?.weekId ?? ctx.schoolDates?.from ?? null;
  // A weekday the household calendar excuses (a stay-home day, a holiday, a
  // trip) is not a Green Week day, even before the grid has reached it.
  const excused = new Set(facts.week?.excusedDays ?? []);
  const days = new Set(from ? [0, 1, 2, 3, 4].map((i) => addDays(from, i))
    .filter((d) => inEffect(rule.effective, d) && !excused.has(d)) : []);
  for (const d of facts.days) {
    if (!inEffect(rule.effective, d.day)) continue;
    // `greenWeek: false` — a weekend, or a tier day off — never counts
    // toward or against the gem.
    if (d.greenWeek === false) { days.delete(d.day); continue; }
    if (d.state === 'exempt') days.delete(d.day); else days.add(d.day);
  }
  const have = facts.days.filter((d) => days.has(d.day) && d.state === 'met').length;
  return { have, need: days.size };
}

/**
 * A green week: every study day green AND the term grid's weekly row
 * satisfied (taxonomy §5). The week row alone covers weekly-cadence work only
 * — it reads `exempt / no_weekly_work` for a learner with none, however the
 * days went — so the days are folded here. Pays once the facts reach Friday
 * (Saturday is payday, D1), never earlier in the week; but a settled (past)
 * non-green day ends it at once.
 */
function weekMet(rule, facts, ctx) {
  const week = facts.week;
  if (!week) return { status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'No week verdict' };
  // Green Week is the five weekday school days: a weekend (now a scripture
  // day for some learners) and a day-off tier day never count toward or
  // against it (`greenWeek: false`, set by the school evidence adapter).
  const schoolDays = facts.days.filter((d) => inEffect(rule.effective, d.day) && d.state !== 'exempt'
    && d.greenWeek !== false).sort(byDay);
  const evidence = [
    ...schoolDays.map((d) => ({ day: d.day, state: d.state, reason: d.reason ?? null })),
    { week: week.weekId, state: week.state, reason: week.reason ?? null },
  ];
  if (week.state === 'unknown' || schoolDays.some((d) => d.state === 'unknown')) {
    return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'Week not worked out yet' };
  }
  const progress = greenWeekProgress(rule, facts, ctx);
  const notGreen = schoolDays.filter((d) => d.state !== 'met');
  // A day that can still be made up (`makeupOpen`, School makeup / D14) is
  // not settled until its makeup deadline passes.
  const settled = (d) => d.makeupOpen !== true && (ctx.today == null ? ctx.weekdaysCovered : !ctx.isOpen(d.day));
  const closedNotGreen = notGreen.filter(settled);
  // A past day is SETTLED: the term grid replays it seeing only evidence
  // stamped before its window closed (term-grid.md "How a past day is
  // judged"), so late work cannot turn it green. A missed settled day ends
  // the week now, not on Saturday. Today and later stay open; `unknown`
  // days returned indeterminate above.
  if (!ctx.weekdaysCovered && !closedNotGreen.length) return { status: 'pending', count: 0, amount: ZERO, evidence, progress, note: 'The week is still going' };
  if (closedNotGreen.length) return { status: 'none', count: 0, amount: ZERO, evidence, progress, note: `Not green: ${closedNotGreen.map((d) => d.day).join(', ')}` };
  if (notGreen.length) return { status: 'pending', count: 0, amount: ZERO, evidence, progress, note: 'Still to finish today' };
  if (!schoolDays.length) return { status: 'none', count: 0, amount: ZERO, evidence, progress, note: 'No school days this week' };
  if (!['met', 'exempt'].includes(week.state)) {
    return week.open
      ? { status: 'pending', count: 0, amount: ZERO, evidence, progress, note: 'Weekly work still to do' }
      : { status: 'none', count: 0, amount: ZERO, evidence, progress, note: 'Weekly work not finished' };
  }
  return { status: 'earned', count: 1, amount: price(rule, 1), evidence, progress, note: null };
}

// A unit is DONE when its work passed, or was graded with no pass bar at all
// (`result` null). "Needs another try", failed, partial, voided and the rest
// are not done — a failed worksheet paid a silver on 2026-10-28.
const UNIT_DONE = new Set(['passed', 'satisfied']);
const unitDone = (u) => u.result == null || UNIT_DONE.has(u.result);

function unit(rule, facts, ctx) {
  // ONE per unit per week, at its first passing day: a retake that passes is
  // the same worksheet, not a second one (it paid twice on 2026-10-28).
  const firstDone = new Map();
  for (const u of [...facts.units].sort(byDay)) {
    if (!unitDone(u) || !matchesUnit(rule.match, u) || !inEffect(rule.effective, u.day)) continue;
    if (!firstDone.has(u.unitId)) firstDone.set(u.unitId, u);
  }
  const matched = [...firstDone.values()].sort(byDay);
  const evidence = matched.map((u) => ({ day: u.day, unitId: u.unitId, subject: u.subject ?? null, ref: ctx.ref(u.unitId) }));
  if (!matched.length) return { status: 'none', count: 0, amount: ZERO, evidence, note: 'None this week' };
  return { status: 'earned', count: matched.length, amount: price(rule, matched.length), evidence, note: null };
}

/**
 * What `rings` in a week are worth under a ring-threshold rule (`rate` per
 * whole N rings, plus every threshold crossed, times the multiplier). Takes
 * the rule or a line's `priced` block. The payout prices each finished
 * workout's running total with it, so a row and the board agree.
 */
export function ringAmount({ rate, thresholds = [], multiplier = 1 }, rings) {
  const crossed = thresholds.filter((t) => rings >= t.at);
  return {
    silver: Math.round((Math.floor(rings / rate.rings) * rate.silver + crossed.reduce((s, t) => s + t.reward.silver, 0)) * multiplier),
    gems: crossed.reduce((s, t) => s + t.reward.gems, 0),
    pearls: crossed.reduce((s, t) => s + (t.reward.pearls ?? 0), 0),
  };
}

function ringThreshold(rule, facts) {
  const rings = facts.rings;
  if (!Number.isFinite(rings)) return { status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'Rings unavailable' };
  const next = rule.thresholds.find((t) => rings < t.at);
  const amount = ringAmount(rule, rings);
  const evidence = rule.thresholds.map((t) => ({ threshold: t.at, reached: rings >= t.at }));
  const unpriced = rule.rate.silver === 0 && !rule.thresholds.length;
  const note = unpriced ? 'No ring rate set'
    : next ? `${next.at - rings} more to ${next.at}` : (rule.thresholds.length ? 'Every threshold reached' : null);
  // The week's workouts (live count above; the payout pays only the final ones, one entry each).
  return { status: paid(amount) ? 'earned' : 'none', count: rings, amount, evidence, note, sessions: facts.ringSessions ?? [] };
}

// Shared gems belong to the contest record. Private balances only receive outright wins.
function contestShare(rule, currency, leaders, ctx) {
  const whole = rule.reward[currency] ?? 0;
  const mode = leaders > 1 ? tieOf(rule, currency) : 'all';
  if (mode === 'none') return 0;
  if (mode !== 'split') return whole;
  if (ctx.awardWeek && currency === 'gems') return 0;
  return ctx.awardWeek ? shareOf(currency, whole, leaders) : Math.floor(whole / leaders);
}

const contestAmount = (rule, leaders, ctx) => ({
  silver: Math.round(contestShare(rule, 'silver', leaders, ctx) * rule.multiplier),
  gems: contestShare(rule, 'gems', leaders, ctx),
  pearls: contestShare(rule, 'pearls', leaders, ctx),
});

function competitiveScores(standings, key) {
  return standings.filter(s => Number.isFinite(s[key]) && s[key] > 0);
}

const paysNoTie = (rule) => tieOf(rule, 'silver') === 'none' && tieOf(rule, 'gems') === 'none'
  && (!rule.reward.pearls || tieOf(rule, 'pearls') === 'none');

/** The winners recorded for this rule's contest; null when it is still open, none are recorded, or this is no award week. */
function recordedWinners(rule, closed, ctx) {
  const winners = closed && ctx.awardWeek ? ctx.decided?.[rule.id]?.winners : null;
  return Array.isArray(winners) ? [...new Set(winners)] : null;
}

/** The other rule this contest's gem is recorded under this week, else null. */
function recordedUnder(ruleId, contest, decided) {
  if (!contest || !decided || Object.hasOwn(decided, ruleId)) return null;
  return Object.keys(decided).find((id) => decided[id]?.contest === contest) ?? null;
}

/**
 * Whether a closed contest may be settled now. In an award week an undecided
 * one waits (pending) until its grace period is over (`graceOver`: a result
 * from just before the close is saved after it), then while its evidence says
 * `settled: false`: a workout that counts can still grow. A recorded winner
 * waits for nothing.
 */
const readyToSettle = (closed, decided, graceOver, settled, ctx) => closed
  && (decided || !ctx.awardWeek || (graceOver === true && settled !== false));

/** The note of a closed contest still in its grace period, else null. */
const graceNote = (closed, decided, graceOver, ctx) => (closed && !decided && ctx.awardWeek && graceOver !== true ? 'Waiting for the last results' : null);

/**
 * The most rings in the roster at the award week's close. A contest line (this
 * one and `activityContest`) names its `winners`, the leaders' ids in
 * standings order, and says whether they were `decided`: read from the record
 * (`ctx.decided`), which outranks the live standings once the contest closed.
 * `closed` below also waits out the grace period and for every counted workout
 * to be settled (`readyToSettle`).
 */
function ringContest(rule, facts, ctx) {
  const recorded = recordedWinners(rule, ctx.contestClosed, ctx);
  const decided = recorded != null;
  const standings = Array.isArray(ctx.standings) ? ctx.standings : null;
  if (!standings && !decided) return { status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'Rings unavailable', leader: false, winners: [], decided };
  const eligible = competitiveScores(standings ?? [], 'rings');
  const best = Math.max(0, ...eligible.map((s) => (Number.isFinite(s.rings) ? s.rings : 0)));
  const leaders = recorded ?? ctx.contenders ?? (best > 0 ? eligible.filter((s) => s.rings === best).map((s) => s.learnerId) : []);
  const leader = leaders.includes(ctx.learnerId);
  const closed = readyToSettle(ctx.contestClosed, decided, ctx.graceOver.rings, !standings?.some((s) => s.settled === false), ctx);
  const waiting = graceNote(ctx.contestClosed, decided, ctx.graceOver.rings, ctx);
  // Unknown rings are null, not 0: a recorded winner is paid without standings.
  const mine = standings?.find((s) => s.learnerId === ctx.learnerId)?.rings ?? facts.rings ?? (standings ? 0 : null);
  const base = { count: mine, evidence: [], leader, winners: leaders, decided };
  if (!leader) return { ...base, status: closed ? 'none' : 'pending', amount: ZERO, note: waiting };
  if (leaders.length > 1 && paysNoTie(rule)) return { ...base, status: closed ? 'none' : 'pending', amount: ZERO, note: 'Tied — this contest pays no tie' };
  const amount = contestAmount(rule, leaders.length, ctx);
  const sharedGem = ctx.awardWeek && rule.reward.gems && leaders.length > 1 ? { sharedGem: true } : null;
  if (!closed) return { ...base, status: 'pending', amount, note: waiting ?? (ctx.contestClosed ? 'Leading — waiting for a workout to finish' : 'Leading — decided Saturday noon') };
  return { ...base, status: paid(amount) || sharedGem ? 'earned' : 'none', ...sharedGem, amount, note: leaders.length > 1 ? 'Tied for the most rings' : null };
}

/**
 * Rings on enough days: at least `min` rings on at least `days` study days of
 * the award week. `facts.ringDays` is the learner's FINISHED workouts summed
 * per study day (the preview groups them; this stays clock-free). Earned the
 * moment the count is reached — a day moved cannot be un-moved — and settled
 * as `none` once the award week has closed short.
 */
function ringDays(rule, facts, ctx) {
  if (!Number.isFinite(facts.rings) || !Array.isArray(facts.ringDays)) {
    return { status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'Rings unavailable', progress: null };
  }
  const days = facts.ringDays.filter((d) => inEffect(rule.effective, d.day)).sort(byDay);
  const evidence = days.map((d) => ({ day: d.day, rings: d.rings, state: d.rings >= rule.min ? 'moved' : 'short' }));
  const have = evidence.filter((e) => e.state === 'moved').length;
  const progress = { have: Math.min(have, rule.days), need: rule.days };
  const note = `${progress.have} of ${rule.days} days`;
  if (have >= rule.days) return { status: 'earned', count: 1, amount: price(rule, 1), evidence, note, progress };
  return { status: ctx.contestClosed ? 'none' : 'pending', count: 0, amount: ZERO, evidence, note, progress };
}

/**
 * The achievement evidence for one activity, or null when it could not be
 * read (the whole source failed, or that activity's provider did).
 * `facts.achievements`: `{days: {activity: [day]}, milestones: {activity:
 * [{key, day, label, level?}]}, played: [{game, day}], unavailable: [activity]}`.
 */
function achievement(facts, activity, part) {
  const a = facts.achievements;
  if (!a || (a.unavailable ?? []).includes(activity)) return null;
  return a[part]?.[activity] ?? [];
}

const UNREADABLE = (note) => ({ status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note, progress: null });

/**
 * The activity done on at least `days` study days of the school week. Earned
 * the moment the count is reached; `none` once the week is over short.
 */
function activityDays(rule, facts, ctx) {
  const list = achievement(facts, rule.match.activity, 'days');
  if (list == null) return UNREADABLE('Could not check this activity');
  const days = [...new Set(list)].filter((d) => inEffect(ctx.schoolDates, d) && inEffect(rule.effective, d)).sort();
  const evidence = days.map((day) => ({ day, state: 'done' }));
  const progress = { have: Math.min(days.length, rule.days), need: rule.days };
  const note = `${progress.have} of ${rule.days} days`;
  if (days.length >= rule.days) return { status: 'earned', count: 1, amount: price(rule, 1), evidence, note, progress };
  return { status: ctx.weekOver ? 'none' : 'pending', count: 0, amount: ZERO, evidence, note, progress };
}

/**
 * At least `count` distinct games or certifications in the school week, each dated
 * by the first day it was played. Earned the moment the count is reached; `none`
 * once the week is over short. When a source could not be read the games known
 * may be too few, so a short count is indeterminate, never "not done".
 */
function activityVariety(rule, facts, ctx) {
  const a = facts.achievements;
  const first = new Map();
  const certifications = rule.match.activity === 'piano-certifications';
  const items = certifications ? a?.milestones?.[rule.match.activity] : a?.played;
  const key = certifications ? 'key' : 'game';
  if (certifications && (!Array.isArray(items) || a.unavailable?.includes(rule.match.activity))) {
    return UNREADABLE('Could not check certifications');
  }
  const played = (items ?? []).filter((p) => typeof p?.[key] === 'string' && typeof p.day === 'string'
    && ctx.inWeek(p) && inEffect(rule.effective, p.day));
  for (const item of played.sort(byDay)) {
    const id = item[key];
    if (id && !first.has(id)) first.set(id, item.day);
  }
  const evidence = [...first].map(([id, day]) => ({ [key]: id, day, state: 'done' }));
  const progress = { have: Math.min(first.size, rule.count), need: rule.count };
  const note = `${progress.have} of ${rule.count} ${certifications ? 'certifications' : 'games'}`;
  if (first.size >= rule.count) return { status: 'earned', count: 1, amount: price(rule, 1), evidence, note, progress };
  if (!a || (a.unavailable ?? []).includes(rule.match.activity)) return { ...UNREADABLE('Could not check every game'), evidence, progress };
  return { status: ctx.weekOver ? 'none' : 'pending', count: 0, amount: ZERO, evidence, note, progress };
}

/** A piece's levels, lowest first: of several reached on one day, the highest is the one paid and shown. */
const LEVEL_ORDER = Object.freeze(['bronze', 'silver', 'gold', 'diamond']);

/**
 * One reward per new achievement this week (a first win at a level, an act
 * completed, a personal best…), oldest day first, then the highest `level`,
 * up to `cap`. A milestone is
 * dated by its source, so it lands in exactly one week and the week's ref
 * stays its idempotency key; one dated before `effective.from` never pays.
 */
function milestone(rule, facts, ctx) {
  const list = achievement(facts, rule.match.activity, 'milestones');
  if (list == null) return UNREADABLE('Could not check this activity');
  const seen = new Set();
  const hits = list
    .filter((m) => m?.key != null && typeof m.day === 'string' && ctx.inWeek(m) && inEffect(rule.effective, m.day))
    .filter((m) => { const k = String(m.key); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1
      : LEVEL_ORDER.indexOf(b.level) - LEVEL_ORDER.indexOf(a.level) || (String(a.key) < String(b.key) ? -1 : 1)));
  const paid = rule.cap ? hits.slice(0, rule.cap.count) : hits;
  const evidence = hits.map((m, i) => ({ day: m.day, key: String(m.key), label: m.label ?? null, level: m.level ?? null, state: i < paid.length ? 'paid' : 'over-cap' }));
  if (!paid.length) return { status: 'none', count: 0, amount: ZERO, evidence, note: 'None this week' };
  const note = hits.length > paid.length ? `Weekly limit reached (${hits.length - paid.length} more)` : null;
  return { status: 'earned', count: paid.length, amount: price(rule, paid.length), evidence, note };
}

/**
 * The best score in the roster for the activity that week (higher is better).
 * `ctx.contests[activity]`: `{standings: [{learnerId, score}], closed}` —
 * leading until `closed`, then won. A score of 0 or less never leads.
 * With no evidence nothing says the contest closed, so its own closing time
 * does: `ring-improved` counts award-week rings and closes with them (Saturday
 * noon), every other activity once the school week is over. A contest may say
 * `settled: false`: see `readyToSettle`.
 */
function activityContest(rule, facts, ctx) {
  const contest = ctx.contests?.[rule.match.activity];
  const readable = Array.isArray(contest?.standings);
  const byRings = rule.match.activity === 'ring-improved';
  const over = readable ? contest.closed : (contest?.closed ?? (byRings ? ctx.contestClosed : ctx.weekOver));
  const graceOver = byRings ? ctx.graceOver.rings : ctx.graceOver.school;
  const recorded = recordedWinners(rule, over, ctx);
  const decided = recorded != null;
  const closed = readyToSettle(over, decided, graceOver, contest?.settled, ctx);
  const waiting = graceNote(over, decided, graceOver, ctx);
  if (!readable && !decided) return { ...UNREADABLE('Could not check this contest'), leader: false, winners: [], decided };
  const standings = readable ? contest.standings : [];
  const scores = competitiveScores(standings, 'score');
  const best = scores.length ? Math.max(...scores.map((s) => s.score)) : null;
  const leaders = recorded ?? ctx.contenders ?? (best == null ? [] : scores.filter((s) => s.score === best).map((s) => s.learnerId));
  const mine = standings.find((s) => s.learnerId === ctx.learnerId)?.score ?? null;
  const leader = leaders.includes(ctx.learnerId);
  const row = standings.find((s) => s.learnerId === ctx.learnerId);
  // What the score measures, when the provider says (a race's time or distance): the board shows that, never the score.
  const shown = Number.isFinite(row?.value) && row?.unit ? { value: row.value, unit: row.unit, course: contest.course ?? null } : {};
  const evidence = mine == null ? [] : [{ score: mine, best, ...shown }];
  const base = { evidence, leader, winners: leaders, decided };
  if (!leader) return { ...base, status: closed ? 'none' : 'pending', count: 0, amount: ZERO, note: waiting };
  if (leaders.length > 1 && paysNoTie(rule)) return { ...base, status: closed ? 'none' : 'pending', count: 0, amount: ZERO, note: 'Tied — this contest pays no tie' };
  const amount = contestAmount(rule, leaders.length, ctx);
  const sharedGem = ctx.awardWeek && rule.reward.gems && leaders.length > 1 ? { sharedGem: true } : null;
  if (!closed) return { ...base, status: 'pending', count: 1, amount, note: waiting ?? 'Leading' };
  return { ...base, status: paid(amount) || sharedGem ? 'earned' : 'none', ...sharedGem, count: 1, amount, note: leaders.length > 1 ? 'Tied for the best' : null };
}

const DEBRIEF_PASS = {
  completed: (f) => f.state === 'completed',
  substantive: (f) => f.state === 'completed' && f.timeliness === 'on-time' && f.substantive === true,
  'quiz-passed': (f) => f.state === 'completed' && f.quizPassed === true,
  teachable: (f) => f.state === 'completed' && f.teachable === true,
};

function debriefDay(rule, facts, ctx) {
  const matched = facts.debriefs.filter((f) => inEffect(rule.effective, f.day)).sort(byDay);
  const pays = DEBRIEF_PASS[rule.match.criterion];
  const hits = matched.filter(pays);
  const unknown = matched.filter((f) => f.state === 'unknown');
  const evidence = matched.map((f) => ({ day: f.day, state: f.state, timeliness: f.timeliness, ref: earningRef({ learnerId: ctx.learnerId, ruleId: rule.id, period: f.day, timeliness: f.timeliness }) }));
  if (hits.length) return { status: 'earned', count: hits.length, amount: price(rule, hits.length), evidence, note: unknown.length ? `${unknown.length} day(s) could not be read` : null };
  if (unknown.length) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, note: 'Debrief record could not be read' };
  if (matched.some((f) => f.state === 'open')) return { status: 'pending', count: 0, amount: ZERO, evidence, note: 'Still to do' };
  return { status: 'none', count: 0, amount: ZERO, evidence, note: matched.length ? 'Not earned this week' : 'No debriefs this week' };
}

/**
 * Every owed debrief day completed (late counts) or excused, with at least one completed:
 * excused only means "does not block" — an all-excused week pays nothing (R9).
 * Friday's grace is Saturday, so it settles after Saturday.
 */
function debriefWeek(rule, facts, ctx) {
  const owed = facts.debriefs.filter((f) => inEffect(rule.effective, f.day)).sort(byDay);
  const evidence = owed.map((f) => ({ day: f.day, state: f.state, timeliness: f.timeliness }));
  // A day-count for the board: one segment per owed day that is not excused; done = completed, late too.
  const counted = owed.filter((f) => f.state !== 'excused');
  const progress = { have: counted.filter((f) => f.state === 'completed').length, need: counted.length };
  if (!owed.length) return { status: 'none', count: 0, amount: ZERO, evidence, progress, note: 'No debriefs this week' };
  if (owed.some((f) => f.state === 'unknown')) return { status: 'indeterminate', count: 0, amount: ZERO, evidence, progress, note: 'Debrief record could not be read' };
  const failed = owed.filter((f) => f.state === 'rejected' || f.state === 'missed');
  if (failed.length) return { status: 'none', count: 0, amount: ZERO, evidence, progress, note: `Not done: ${failed.map((f) => f.day).join(', ')}` };
  if (!owed.some((f) => f.state === 'completed' || f.state === 'open')) return { status: 'none', count: 0, amount: ZERO, evidence, progress, note: 'No debriefs done this week' };
  const lastDay = owed[owed.length - 1].day;
  const graceClosed = ctx.today != null && addDays(lastDay, 1) < ctx.today;
  if (owed.some((f) => f.state === 'open') || !graceClosed) return { status: 'pending', count: 0, amount: ZERO, evidence, progress, note: 'The week is still going' };
  return { status: 'earned', count: 1, amount: price(rule, 1), evidence, progress, note: null };
}

// A kind with no evaluator here cannot be judged: its line says so, and the week's other lines still price.
const unhandled = () => UNREADABLE('This kind of rule cannot be checked yet');

const EVALUATORS = {
  'debrief-day': debriefDay,
  'debrief-week': debriefWeek,
  'school-activity': schoolActivity,
  'section-day': sectionDay,
  'section-week': sectionWeek,
  'day-met': dayMet,
  'week-met': weekMet,
  unit,
  'ring-threshold': ringThreshold,
  'ring-contest': ringContest,
  'ring-days': ringDays,
  'activity-days': activityDays,
  'activity-contest': activityContest,
  milestone,
  'activity-variety': activityVariety,
};

/** The rule with no pearl in its reward or thresholds, so neither a line nor what is priced from it later has one. */
function withoutPearls(rule) {
  const strip = ({ pearls, ...reward }) => reward;
  return {
    ...rule, reward: strip(rule.reward),
    ...(rule.thresholds ? { thresholds: rule.thresholds.map((t) => ({ ...t, reward: strip(t.reward) })) } : {}),
  };
}

function windowDates(window) {
  if (!window) return null;
  return { from: String(window.from).slice(0, 10), to: String(window.to).slice(0, 10) };
}

// Compute one roster-wide order before projecting the current learner. An
// open lead costs nothing and recorded winners reserve capacity first.
// Review the submitted result, not the learner in general. A changed score or
// a different week's evidence must never inherit a previous decision.
function reviewFor(rule, week, person, score, evidence, reviews, closed) {
  const key = JSON.stringify([week, rule.id, person, rule.kind, rule.match, score, evidence]);
  const decision = reviews[key]?.state ?? 'pending';
  const state = closed && ['pending', 'disputed'].includes(decision) ? 'expired' : decision;
  return { key, state, person, week, ruleId: rule.id, title: rule.label, score };
}

function reviewedScores({ ruleset, week, learnerId, standings, contests, reviews, closed, decided }) {
  const byRule = new Map();
  for (const rule of ruleset.rules) {
    if (!rule.requiresApproval || !CONTEST_KINDS.has(rule.kind)) continue;
    const rings = rule.kind === 'ring-contest';
    const activity = rule.match.activity;
    const event = contests?.[activity];
    const rows = rings ? standings : event?.standings;
    if (!Array.isArray(rows)) continue;
    // A deadlock covers every score in this contest, including later replacements.
    const excluded = new Set(Object.values(reviews)
      .filter(review => review.state === 'disqualified' && review.week === week && review.ruleId === rule.id)
      .flatMap(review => review.participants));
    let mine;
    const accepted = rows.filter(row => {
      const score = rings ? row.rings : row.score;
      if (!Number.isFinite(score) || score <= 0) return false;
      const review = reviewFor(rule, week, row.learnerId, row.value ?? score,
        [score, row.unit, event?.course], reviews, closed || Boolean(decided?.[rule.id]));
      if (row.unit) review.unit = row.unit;
      if (excluded.has(row.learnerId)) review.state = 'disqualified';
      if (row.learnerId === learnerId) mine = review;
      return review.state === 'approved';
    });
    // Ring scoring closes on Saturday. Keep the review window open through
    // Sunday so a recorded winner cannot preempt a parent's decision.
    const waiting = !closed && !decided?.[rule.id];
    byRule.set(rule.id, { mine, rows: accepted, waiting, context: rings
      ? { standings: accepted, ...(waiting && { contestClosed: false }) }
      : { contests: { ...contests, [activity]: { ...event, standings: accepted, ...(waiting && { closed: false }) } } } });

  }
  return byRule;
}

function allocationFor({ selected, reviewed, ruleset, contests, standings, contestClosed, graceOver, policy, previousWins, decided }) {
  const scores = {};
  const pending = new Set();
  const originals = new Map(ruleset.rules.map(rule => [rule.id, rule]));
  for (const { id, ruleId } of selected) {
    const rule = originals.get(ruleId);
    const rings = rule.kind === 'ring-contest';
    const activity = rule.match?.activity;
    const event = contests?.[activity];
    const rows = reviewed.get(ruleId)?.rows ?? (rings ? standings : event?.standings);
    scores[id] = Array.isArray(rows) ? (rings ? rows.map(row => ({ ...row, score: row.rings })) : rows) : [];
    const grace = rings || activity === 'ring-improved' ? graceOver.rings : graceOver.school;
    const settled = rings ? !scores[id].some(row => row.settled === false) : event?.settled;
    if (reviewed.get(ruleId)?.waiting || !readyToSettle(rings ? contestClosed : event?.closed, false, grace, settled, { awardWeek: true })
        || recordedUnder(ruleId, id, decided)) pending.add(id);
  }
  const awards = awardContests(selected, scores, previousWins, {
    ...policy, decided, pending,
    eligible(ruleId, id) {
      const override = ruleset.users?.[id]?.rules?.[ruleId];
      return !override?.disabled && (override?.reward ?? originals.get(ruleId).reward).gems > 0;
    },
  });
  return new Map(awards.map(result => [result.contestId, result]));
}

/**
 * @param {object} args
 * @param {object} args.ruleset - validated (`validateRuleset`)
 * @param {Array} [args.draw] - ordered contests from the weekly snapshot
 * @param {string} args.learnerId
 * @param {{sectionDays: object[], days: object[], week: object|null, units: object[], rings: number|null, ringSessions?: object[]}} args.facts
 *   `ringSessions`: the learner's award-week workouts (`fitnessRingsProvider.standings`)
 *   `ringDays`: those workouts that are final, summed per study day: `[{day, rings}]` (ring-days)
 * @param {Array<{learnerId: string, rings: number, settled?: boolean}>|null} args.standings - the roster's award-week
 *   rings (contest); `settled: false` while a workout behind them can still grow
 * @param {boolean} args.contestClosed - the award week has closed
 * @param {{rings?: boolean, school?: boolean}} [args.graceOver] - whether the wait for late saves after
 *   the ring award week, and after the school week, is over. Until it is, an award week's undecided
 *   contests stay pending; left out reads as not over.
 * @param {Record<string, {standings: Array<{learnerId, score}>, closed: boolean, settled?: boolean}>|null} [args.contests]
 *   the roster's activity contests (activity-contest), null when unreadable
 *   `facts.achievements`: this learner's achievement evidence (activity-days, milestone, activity-variety), null when unreadable
 * @param {Record<string, {winners: string[], contest?: string}>|null} [args.decided] - contests already
 *   decided, by rule id: once closed, these winners are paid, whatever the
 *   standings now say. An open contest, or a week before `awardsFrom`, ignores its record.
 *   A record of the same `contest` under another rule id leaves this rule's line
 *   indeterminate (`decidedUnder`): the week's gem for it is spoken for.
 * @param {{school: {from, to}, rings: {from, to}}} args.windows
 * @param {{school?: boolean|'outside-term', contestResults?: boolean}} [args.unavailable] - a whole evidence source
 *   failed (or the week lies outside the school term): its lines are
 *   indeterminate, never read as "not done". (Rings signal the same with
 *   `rings: null` / `standings: null`.) `contestResults`: the recorded winners
 *   could not be read, so an award week's contests are indeterminate, never
 *   judged by the live standings.
 * @param {string|null} [args.today] - the current study day. Today and later
 *   are OPEN: their unfinished work is "still to do", never missed. A week
 *   settles once its Friday has passed (Saturday is payday, D1).
 */
export function evaluateEarnings({ reviews = {}, reviewsClosed = false, ruleset, draw, learnerId, facts, standings = null, contestClosed = false, graceOver = {}, contests = null, decided = null, previousWins = new Map(), windows, unavailable = {}, today = null }) {
  const f = { sectionDays: [], days: [], week: null, units: [], debriefs: [], rings: null, ringSessions: [], ringDays: null, achievements: null, ...(facts ?? {}) };
  const schoolDates = windowDates(windows?.school);
  // A daily verdict is a snapshot, not an increment. Replaying a source
  // row replaces the previous verdict for that learner and study day.
  const forLearner = row => row.learnerId == null || row.learnerId === learnerId;
  if (f.week && (!forLearner(f.week) || (schoolDates && f.week.weekId !== schoolDates.from))) f.week = null;
  const inWeek = row => forLearner(row) && inEffect(schoolDates, row.day);
  const daily = (rows, key = row => row.day) => [...new Map(rows.filter(inWeek).map(row => [key(row), row])).values()];
  f.days = daily(f.days);
  f.debriefs = daily(f.debriefs);
  if (Array.isArray(f.ringDays)) f.ringDays = daily(f.ringDays);
  f.units = f.units.filter(inWeek);
  f.sectionDays = daily(f.sectionDays, row => JSON.stringify([row.subject, row.day]));
  const isOpen = (day) => today != null && day >= today;
  // A week's verdict is final only once its Friday has passed (or the week
  // has closed). A row DATED Friday is not a Friday that is over: today's row
  // is live, and all-green-so-far on a Wednesday is still pending.
  const weekId = f.week?.weekId ?? schoolDates?.from ?? null;
  const friday = weekId ? addDays(weekId, 4) : null;
  const weekdaysCovered = f.week?.open === false || (today != null && friday != null && friday < today);
  const notStarted = today != null && schoolDates != null && schoolDates.from > today;
  const unknownDays = (rule) => f.days.filter((d) => d.state === 'unknown' && inEffect(rule.effective, d.day));
  const awardWeek = isAwardWeek(ruleset, schoolDates?.from);
  const lines = [];
  const policy = awardWeek ? ruleset.gemLimits?.filter(x => x.from <= schoolDates.from).at(-1) : null;
  const limit = policy?.maxPerUser;
  const valued = awardWeek && ruleset.weeklyGoldFrom && schoolDates.from >= ruleset.weeklyGoldFrom;
  const selected = awardWeek ? draw ?? weeklyDraw({ week: schoolDates.from, rules: ruleset }) : [];
  const prizes = new Map(selected.map(c => [c.id, c.prize]));
  const reviewed = reviewedScores({ ruleset, week: schoolDates?.from, learnerId, standings, contests, reviews, closed: reviewsClosed, decided });
  const results = allocationFor({ selected, reviewed, ruleset, contests, standings, contestClosed, graceOver, policy, previousWins, decided });
  for (const resolved of resolveRules(ruleset, learnerId)) {
    if (!overlaps(resolved.effective, schoolDates)) continue;
    const candidate = awardWeek ? gemContestOf(ruleset, resolved) : null;
    const contest = results.has(candidate) ? candidate : null;
    // Keep the ordinary Silver line when an activity did not draw a Gem.
    const rule = !awardWeek ? withoutPearls(resolved) : candidate && !contest
      ? { ...resolved, reward: { ...resolved.reward, gems: 0 } } : resolved;
    if (candidate && !contest && !rule.reward.silver) continue;
    const school = SCHOOL_KINDS.has(rule.kind);
    // Every line — school or rings — is keyed and scoped by the school week's
    // Monday. The ring award week's start is a UTC instant; east of UTC its
    // date would be the Sunday before.
    const period = schoolDates?.from ?? 'unknown';
    const timeliness = 'on-time'; // makeup work (D14) will vary this
    const ref = earningRef({ learnerId, ruleId: rule.id, period, timeliness });
    const priced = {
      revision: ruleset.revision, reward: rule.reward, multiplier: rule.multiplier,
      ...(rule.kind === 'ring-threshold' ? { rate: rule.rate, thresholds: rule.thresholds } : {}),
    };
    const base = { ruleId: rule.id, label: rule.label, kind: rule.kind, match: rule.match, effective: rule.effective ?? null, overridden: rule.overridden, priced, ref, timeliness };
    if (rule.disabled) {
      lines.push({ ...base, status: 'disabled', count: 0, amount: ZERO, evidence: [], note: 'Off for this learner' });
      continue;
    }
    if (school && unavailable.school) {
      const note = unavailable.school === 'outside-term' ? 'Outside the school term' : 'School evidence unavailable';
      lines.push({ ...base, status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note });
      continue;
    }
    if (school && notStarted) {
      lines.push({ ...base, status: 'pending', count: 0, amount: ZERO, evidence: [], note: 'Not started yet' });
      continue;
    }
    if (awardWeek && unavailable.contestResults && CONTEST_KINDS.has(rule.kind)) {
      lines.push({ ...base, status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'Contest results unavailable', leader: false, winners: [], decided: false });
      continue;
    }
    if (contest) base.contest = contest;
    if (contest && valued) base.prize = decided?.[rule.id]?.prize ?? prizes.get(contest);
    if (valued && rule.reward.pearls) base.pearlGold = policy?.draw?.pearlGold ?? 1;
    const capped = contest && limit;
    if (capped) base.gemLimit = limit;
    const decidedUnder = recordedUnder(rule.id, contest, decided);
    if (decidedUnder) {
      lines.push({ ...base, status: 'indeterminate', count: 0, amount: ZERO, evidence: [], note: 'Already decided this week under another rule', leader: false, winners: [], decided: false, decidedUnder });
      continue;
    }
    const ctx = {
      contenders: results.get(contest)?.contenders,
      learnerId, today, standings, contestClosed, graceOver, contests, decided, weekdaysCovered, isOpen, unknownDays, schoolDates, inWeek,
      ...reviewed.get(rule.id)?.context,
      awardWeek,
      weekOver: today != null && schoolDates != null && schoolDates.to < today,
      ref: (occurrence) => earningRef({ learnerId, ruleId: rule.id, period: occurrence }),
    };
    const penalty = rule.makeup !== undefined ? rule.makeup : (ruleset.makeup ?? null);
    const line = withMakeupPenalty({ ...base, ...(EVALUATORS[rule.kind] ?? unhandled)(rule, f, ctx) }, rule, penalty, f);
    // Eligibility changes the Gem only. Preserve the raw competition's Silver
    // winners separately so a replay cannot move their Silver to a runner-up.
    const record = decided?.[rule.id];
    if (contest && rule.reward.silver && (record?.silverWinners || capped || policy?.cooldownWeeks
        || policy?.requireTwo || results.get(contest).leaderIds.length !== line.winners.length
        || Object.values(ruleset.users ?? {}).some(u => u.rules?.[rule.id]))) {
      const silver = EVALUATORS[rule.kind](rule, f, {
        ...ctx, contenders: undefined,
        decided: record ? { [rule.id]: { winners: record.silverWinners ?? record.winners } } : null,
      });
      line.silverWinners = silver.winners;
      line.amount = { ...line.amount, silver: silver.amount.silver };
      if (['earned', 'none'].includes(line.status)) line.status = paid(line.amount) || line.sharedGem ? 'earned' : 'none';
    }
    // A recorded winner is final even when live evidence has since changed.
    let review = line.decided ? undefined : reviewed.get(rule.id)?.mine;
    if (rule.requiresApproval && rule.reward.pearls && line.status === 'earned') {
      review = reviewFor(rule, period, learnerId, line.progress?.have ?? line.count, line.evidence.filter(item => item.state !== 'over-cap'), reviews, reviewsClosed);
    }
    if (review) {
      Object.defineProperty(line, 'review', { value: review });
      if (review.state !== 'approved') {
        // The contest's status governs recording the winner for everyone.
        // A decline during play cannot close it early for the other players.
        if (!CONTEST_KINDS.has(rule.kind)) line.status = ['pending', 'disputed'].includes(review.state) ? 'pending' : 'none';
        line.note = {
          pending: 'Waiting for sign-off', disputed: 'Disputed · Waiting for a parent',
          disqualified: 'Disqualified this week', declined: 'Declined', expired: 'Week closed without sign-off',
        }[review.state];
        line.amount = ZERO;
        if (CONTEST_KINDS.has(rule.kind)) line.count = 0;
      }
    }
    // Internal roster result for the authorized projection. Keep the existing
    // preview wire format free of additional participants and eligibility.
    if (contest) Object.defineProperty(line, 'contestResult', { value: results.get(contest) });
    lines.push(line);
  }
  const sum = (status) => {
    const amounts = lines.filter((l) => l.status === status).map((l) => l.amount);
    const total = (currency) => sumCoins(currency, amounts.map((a) => a[currency]));
    return { silver: total('silver'), gems: total('gems'), pearls: total('pearls') };
  };
  return {
    learnerId,
    currency: ruleset.currency ?? 'silver',
    rulesRevision: ruleset.revision,
    multiplier: ruleset.users?.[learnerId]?.multiplier ?? 1,
    windows,
    totals: sum('earned'),
    pending: sum('pending'),
    lines,
  };
}

/** Pure preview from one learner's evaluator input. Terms own the period and
 * pricing. The proposed rule is local to this call and never enters payout. */
export function evaluateGoals(terms, learnerId, evidence) {
  const { week, rules, draw } = terms;
  const preview = terms.preview?.certifications === true
    && !rules.rules.some(rule => rule.match?.activity === 'piano-certifications');
  const ruleset = preview ? validateRuleset({ ...rules, rules: [...rules.rules, certificationGoal(week)] }) : rules;
  const school = { from: week, to: addDays(week, 6) };
  const { lines } = evaluateEarnings({ ...evidence, ruleset, learnerId, draw, windows: { school } });
  const byId = new Map(ruleset.rules.map(rule => [rule.id, rule]));
  return lines.filter(line => line.status !== 'disabled' && line.priced.reward.pearls > 0)
    .map(line => goalFromLine(line, byId.get(line.ruleId)));
}
