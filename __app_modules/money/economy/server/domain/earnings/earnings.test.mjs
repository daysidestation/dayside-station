import { describe, it, expect } from 'vitest';
import {
  RULE_KINDS, CURRENCIES, DEFAULT_RULESET, validateRuleset, resolveRules, withUserOverride, evaluateEarnings, earningRef, tieOf, isAwardRule,
} from "./index.mjs";
import { CURRENCIES as LEDGER_CURRENCIES } from "../index.mjs";

const WEEK = { from: '2026-09-21', to: '2026-09-27' };
const RINGS_WEEK = { from: '2026-09-21T11:00:00.000Z', to: '2026-09-26T19:00:00.000Z' };
const days = (list) => list.map(([day, state, reason = null]) => ({ day, state, reason, timeliness: 'on-time' }));
const sections = (subject, list) => list.map(([day, state, reason = null]) => ({ day, subject, state, reason, timeliness: 'on-time' }));

const ruleset = (rules, users = {}) => validateRuleset({ revision: 4, currency: 'silver', rules, users });

function evaluate(rs, facts = {}, extra = {}) {
  return evaluateEarnings({
    ruleset: rs, learnerId: 'kid',
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, ...facts },
    standings: null, contestClosed: false, windows: { school: WEEK, rings: RINGS_WEEK }, today: '2026-09-26', ...extra,
  });
}
const line = (out, id) => out.lines.find((l) => l.ruleId === id);

describe('validateRuleset', () => {
  it('knows fourteen kinds, one per earning trigger', () => {
    expect(RULE_KINDS).toEqual(['unit', 'school-activity', 'section-day', 'section-week', 'day-met', 'week-met', 'ring-threshold', 'ring-contest', 'debrief-day', 'debrief-week', 'ring-days', 'activity-days', 'activity-contest', 'milestone', 'activity-variety']);
  });

  it('normalizes a bare number reward to silver and fills defaults', () => {
    const rs = ruleset([{ id: 'green-day', kind: 'day-met', reward: 2 }]);
    expect(rs.rules[0]).toMatchObject({ id: 'green-day', label: 'green-day', reward: { silver: 2, gems: 0 }, match: {} });
    expect(rs).toMatchObject({ revision: 4, currency: 'silver', users: {} });
  });

  it('refuses an unknown kind, a duplicate id, a negative reward, and a section rule with no subject', () => {
    expect(() => ruleset([{ id: 'x', kind: 'bonus', reward: 1 }])).toThrow(/kind/);
    expect(() => ruleset([{ id: 'x', kind: 'day-met', reward: 1 }, { id: 'x', kind: 'week-met', reward: 1 }])).toThrow(/duplicate/);
    expect(() => ruleset([{ id: 'x', kind: 'day-met', reward: -1 }])).toThrow(/reward/);
    expect(() => ruleset([{ id: 'x', kind: 'section-day', reward: 1 }])).toThrow(/subject/);
  });

  it('refuses a user override for a rule that does not exist, and a bad multiplier', () => {
    const rules = [{ id: 'green-day', kind: 'day-met', reward: 1 }];
    expect(() => ruleset(rules, { kid: { rules: { nope: { reward: 1 } } } })).toThrow(/nope/);
    expect(() => ruleset(rules, { kid: { multiplier: 0 } })).toThrow(/multiplier/);
    expect(() => ruleset(rules, { kid: { multiplier: 11 } })).toThrow(/multiplier/);
  });

  it('shares the ledger currency list, but a rule never pays gold', () => {
    expect(CURRENCIES).toBe(LEDGER_CURRENCIES);
    expect(() => ruleset([{ id: 'x', kind: 'day-met', reward: { copper: 1 } }])).toThrow(/unknown currency/);
    expect(() => ruleset([{ id: 'x', kind: 'day-met', reward: { silver: 1, gold: 1 } }])).toThrow(/gold/);
  });

  it('sorts ring thresholds and refuses a non-positive one', () => {
    const rs = ruleset([{ id: 'rings', kind: 'ring-threshold', rate: { rings: 1, silver: 1 }, thresholds: [{ at: 40, reward: 10 }, { at: 20, reward: 5 }] }]);
    expect(rs.rules[0].thresholds.map((t) => t.at)).toEqual([20, 40]);
    expect(() => ruleset([{ id: 'rings', kind: 'ring-threshold', thresholds: [{ at: 0, reward: 1 }] }])).toThrow(/threshold/);
  });

  it('ships a default ruleset that validates', () => {
    const rs = validateRuleset(DEFAULT_RULESET);
    expect(rs.rules.map((r) => r.kind)).toEqual(expect.arrayContaining(['school-activity', 'section-week', 'day-met', 'week-met', 'ring-threshold', 'ring-contest']));
  });
});

describe('gems and pearls (awardsFrom)', () => {
  const FROM = '2026-12-28';
  const doc = (rules, extra = {}) => validateRuleset({ rules, ...extra });
  // Starts each rule at FROM unless it says otherwise or ended before it.
  const starting = (r) => (r.effective?.to < FROM ? r : { ...r, effective: { from: FROM, ...r.effective } });
  const award = (rules, users) => doc([].concat(rules).map(starting), { awardsFrom: FROM, users });
  const contest = (over = {}) => ({ id: 'race', kind: 'activity-contest', match: { activity: 'race' }, tie: { silver: 'all', gems: 'split' }, reward: { silver: 2, gems: 1 }, award: { category: 'racing' }, ...over });
  const standard = (over = {}) => ({ id: 'move', kind: 'ring-days', reward: { pearls: 1 }, award: { category: 'moving' }, ...over });

  it('keeps a fractional pearl reward, and still refuses gold', () => {
    expect(doc([standard()]).rules[0].reward).toEqual({ silver: 0, gems: 0, pearls: 1 });
    expect(doc([standard({ reward: 2 })]).rules[0].reward).toEqual({ silver: 2, gems: 0 });
    expect(doc([standard({ reward: { silver: 2, pearls: 0 } })]).rules[0].reward).toEqual({ silver: 2, gems: 0 });
    expect(() => doc([standard({ reward: { pearls: 0.5 } })])).not.toThrow();
    expect(() => doc([standard({ reward: { pearls: 0.0000001 } })])).toThrow(/six decimal/);
    expect(() => doc([contest({ reward: { gems: 0.5 } })])).toThrow(/reward\.gems must be a whole number/);
    expect(() => doc([standard({ reward: { gold: 1 } })])).toThrow(/gold/);
  });

  it('takes a tie per currency, or one for every currency', () => {
    for (const kind of ['ring-contest', 'activity-contest']) {
      const [rule] = doc([contest({ kind })]).rules;
      expect(rule.tie).toEqual({ silver: 'all', gems: 'split' });
      expect([tieOf(rule, 'silver'), tieOf(rule, 'gems'), tieOf(rule, 'pearls')]).toEqual(['all', 'split', 'all']);
    }
    expect(tieOf({ tie: 'none' }, 'gems')).toBe('none');
    expect(tieOf({}, 'gems')).toBe('all');
    expect(doc([contest({ tie: undefined })]).rules[0].tie).toBe('all');
    expect(() => doc([contest({ tie: { copper: 'all' } })])).toThrow(/tie has an unknown currency "copper"/);
    expect(() => doc([contest({ tie: { gems: 'coin' } })])).toThrow(/tie\.gems must be all, split or none/);
    expect(() => doc([contest({ tie: ['all'] })])).toThrow(/tie/);
  });

  it('awardsFrom is an optional real Monday, kept by an override edit', () => {
    expect(doc([standard()])).not.toHaveProperty('awardsFrom');
    expect(doc([standard()], { awardsFrom: null })).not.toHaveProperty('awardsFrom');
    const rs = award(standard());
    expect(rs.awardsFrom).toBe(FROM);
    expect(withUserOverride(rs, 'kid-a', { multiplier: 2 }).awardsFrom).toBe(FROM);
    for (const bad of ['2026-12-29', '2026-02-30', '2026-13-01', 'soon', 20261228]) {
      expect(() => doc([standard()], { awardsFrom: bad })).toThrow(/awardsFrom/);
    }
  });

  it('gems are for contests and pearls for standards', () => {
    expect(() => award([contest(), standard()])).not.toThrow();
    expect(() => award(standard({ reward: { gems: 1 } }))).toThrow(/"move".*cannot pay a gem/);
    for (const kind of ['ring-contest', 'activity-contest']) {
      expect(() => award(contest({ kind, reward: { pearls: 1 } }))).toThrow(/"race".*cannot pay a pearl/);
    }
  });

  it('a gem is one per contest, split on a tie', () => {
    for (const tie of [undefined, 'all', 'none', { silver: 'split' }]) expect(() => award(contest({ tie }))).toThrow(/tie.*split/);
    expect(() => award(contest({ tie: 'split' }))).not.toThrow();
    expect(() => award(contest({ tie: 'all', reward: 5 }))).not.toThrow();
    expect(() => award(contest({ reward: { gems: 2 } }))).toThrow(/at most 1/);
  });

  it('a pearl is one per week: never on a rule that can pay more often', () => {
    expect(() => award(standard({ reward: { pearls: 2 } }))).toThrow(/at most 1/);
    const piece = (cap) => standard({ kind: 'milestone', match: { activity: 'piano-whole-piece' }, cap });
    expect(() => award(piece())).toThrow(/cap\.count/);
    expect(() => award(piece({ count: 2 }))).toThrow(/cap\.count/);
    expect(() => award(piece({ count: 1 }))).not.toThrow();
    for (const over of [
      { kind: 'unit' }, { kind: 'day-met' }, { kind: 'section-day', match: { subject: 'language' } },
      { kind: 'debrief-day', match: { criterion: 'completed' } }, { kind: 'ring-threshold' },
    ]) expect(() => award(standard(over)), over.kind).toThrow(/more than once a week/);
    for (const over of [
      { kind: 'week-met' }, { kind: 'section-week', match: { subject: 'scripture' } }, { kind: 'debrief-week' },
      { kind: 'activity-days', match: { activity: 'card-goal' } }, { kind: 'activity-variety', match: { activity: 'game-variety' } },
    ]) expect(() => award(standard(over)), over.kind).not.toThrow();
  });

  it('a ring threshold pays neither, in the rule or a learner\'s own', () => {
    const rings = { id: 'rings', kind: 'ring-threshold', award: { category: 'rings' }, thresholds: [{ at: 100, reward: { silver: 1 } }] };
    for (const reward of [{ gems: 1 }, { pearls: 1 }]) {
      expect(() => award({ ...rings, thresholds: [{ at: 100, reward }] })).toThrow(/thresholds.*silver only/);
      expect(() => award(rings, { 'kid-a': { rules: { rings: { thresholds: [{ at: 100, reward }] } } } })).toThrow(/users\.kid-a.*silver only/);
    }
  });

  it('every award has its own category', () => {
    expect(() => award(standard({ award: { label: 'Moving' } }))).toThrow(/award\.category/);
    expect(() => award([standard(), contest({ award: { category: 'moving' } })])).toThrow(/"move" and "race".*"moving"/);
    expect(() => award([standard(), contest({ reward: 1, award: { category: 'moving' } })])).not.toThrow();
  });

  it('a contest has one gem, whatever its rules are called', () => {
    const other = { id: 'other', award: { category: 'other' } };
    expect(() => award([contest(), contest(other)])).toThrow(/"race" and "other" both pay a gem for the same contest \(activity-contest:race\)/);
    expect(() => award([contest({ kind: 'ring-contest' }), contest({ kind: 'ring-contest', ...other })])).toThrow(/same contest \(ring-contest\)/);
    expect(() => award([contest(), contest({ ...other, reward: 1 })], { 'kid-a': { rules: { other: { reward: { gems: 1 } } } } })).toThrow(/same contest/);
    expect(() => award([contest(), contest({ ...other, reward: 1 })])).not.toThrow();
    expect(() => award([contest(), contest({ ...other, match: { activity: 'glider-score' } }), contest({ kind: 'ring-contest', id: 'rings', award: { category: 'rings' } })])).not.toThrow();
  });

  it('an award may be handed on at a week boundary, never within a week', () => {
    const until = (to) => ({ effective: { to } });
    const since = (from) => ({ id: 'next', effective: { from } });
    for (const make of [standard, contest]) {
      expect(() => award([make(until('2027-01-03')), make(since('2027-01-04'))])).not.toThrow();
      expect(() => award([make(until('2027-01-10')), make(since('2027-01-04'))])).toThrow(/"(move|race)" and "next"/);
      expect(() => award([make(until('2027-01-06'))])).toThrow(/effective\.to must be a Sunday/);
      expect(() => award([make(since('2027-01-07'))])).toThrow(/effective\.from must be a Monday/);
    }
    expect(() => award([contest(until('2027-01-10')), contest({ ...since('2027-01-04'), award: { category: 'other' } })])).toThrow(/same contest/);
    // A rule that pays silver alone may start and end on any day.
    expect(() => award(standard({ reward: 1, effective: { from: '2026-12-30', to: '2027-01-07' } }))).not.toThrow();
  });

  it('an award starts at awardsFrom or later, so it never reaches a week already settled', () => {
    const at = (rule, users) => () => doc([rule], { awardsFrom: FROM, users });
    for (const make of [standard, contest]) {
      for (const effective of [undefined, { to: '2027-01-03' }, { from: '2026-12-21' }]) {
        expect(at(make({ effective }))).toThrow(/effective\.from must be a Monday on or after 2026-12-28: end the old rule the Sunday before and add a new one/);
      }
      expect(at(make({ effective: { from: FROM } }))).not.toThrow();
    }
    const own = { 'kid-a': { rules: { move: { reward: { pearls: 1 } } } } };
    expect(at(standard({ reward: 1 }), own)).toThrow(/"move".*on or after 2026-12-28/);
    expect(at(standard({ reward: 1 }))).not.toThrow(); // silver alone needs no start
  });

  it('reads a YAML date, and refuses an impossible or inverted range on a rule still in force', () => {
    const rs = doc([standard({ effective: { from: new Date('2026-12-28T00:00:00Z'), to: new Date('2027-01-03T00:00:00Z') } })], { awardsFrom: new Date('2026-12-28T00:00:00Z') });
    expect(rs.awardsFrom).toBe(FROM);
    expect(rs.rules[0].effective).toEqual({ from: FROM, to: '2027-01-03' });
    expect(() => doc([standard()], { awardsFrom: new Date(NaN) })).toThrow(/awardsFrom/);
    const dated = (effective) => standard({ reward: 1, effective });
    expect(() => award(dated({ to: '2027-02-30' }))).toThrow(/effective\.to must be a real date/);
    expect(() => award(dated({ from: '2027-02-01', to: '2027-01-01' }))).toThrow(/effective\.from must not be after/);
    // Starting under the new model and ending before it: a mistyped year, not an old rule.
    expect(() => award(dated({ from: '2027-02-01', to: '2026-12-01' }))).toThrow(/effective\.from must not be after/);
    // An older file, and a rule that has ended, are read as they always were.
    expect(() => doc([dated({ to: '2027-02-30' }), { ...dated({ from: '2027-02-01', to: '2027-01-01' }), id: 'b' }])).not.toThrow();
    expect(() => award(dated({ from: '2026-12-01', to: '2026-11-31' }))).not.toThrow();
  });

  it('a refusal says how to put it right', () => {
    expect(() => award(contest({ tie: 'all' }))).toThrow(/set the gem tie to split/);
    expect(() => award(standard({ reward: { gems: 1 } }))).toThrow(/only a contest pays gems; use a pearl/);
    let message = '';
    try { award(standard({ kind: 'ring-threshold', reward: { gems: 1 } })); } catch (err) { message = err.message; }
    expect(message).toMatch(/cannot pay a gem: only a contest pays gems$/);
  });

  it('a learner\'s own reward is held to the same rules', () => {
    const own = (ruleId, reward) => ({ 'kid-a': { rules: { [ruleId]: { reward } } } });
    expect(() => award(standard(), own('move', { gems: 1 }))).toThrow(/users\.kid-a.*cannot pay a gem/);
    expect(() => award(standard(), own('move', { pearls: 2 }))).toThrow(/users\.kid-a.*at most 1/);
    expect(() => award(contest({ reward: 1, tie: 'all' }), own('race', { gems: 1 }))).toThrow(/users\.kid-a.*split/);
    expect(() => award(standard({ reward: 1, award: undefined }), own('move', { pearls: 1 }))).toThrow(/award\.category/);
    expect(() => award([standard({ reward: 1 }), contest({ award: { category: 'moving' } })], own('move', { pearls: 1 }))).toThrow(/"moving"/);
    expect(() => award(standard(), { 'kid-a': own('move', { pearls: 1 })['kid-a'], 'kid-b': own('move', { silver: 1 })['kid-a'] })).not.toThrow();
    expect(() => withUserOverride(award(standard()), 'kid-a', { rules: { move: { reward: { gems: 1 } } } })).toThrow(/cannot pay a gem/);
  });

  it('a rule that ended before awardsFrom keeps its old shape; without awardsFrom nothing changes', () => {
    const old = { id: 'old', kind: 'day-met', reward: { gems: 3 } };
    expect(() => award({ ...old, effective: { to: '2026-12-27' } }, { 'kid-a': { rules: { old: { reward: { gems: 2 } } } } })).not.toThrow();
    expect(() => award({ ...old, effective: { to: '2026-12-28' } })).toThrow(/cannot pay a gem/);
    expect(() => doc([old, contest({ tie: 'all', reward: { gems: 5 } })])).not.toThrow();
    expect(isAwardRule({}, undefined)).toBe(false);
    expect(isAwardRule({}, FROM)).toBe(true);
  });

  it('activity-variety asks for 2 to 10 different games, 4 by default', () => {
    const variety = (over = {}) => ({ id: 'variety', kind: 'activity-variety', match: { activity: 'game-variety' }, reward: 1, ...over });
    expect(doc([variety()]).rules[0].count).toBe(4);
    expect(doc([variety({ count: 10 })]).rules[0].count).toBe(10);
    for (const count of [1, 11, 2.5]) expect(() => doc([variety({ count })])).toThrow(/count must be a whole number from 2 to 10/);
    expect(() => doc([variety({ match: {} })])).toThrow(/match\.activity/);
  });

  it('a kind with no evaluator is indeterminate and leaves the other lines alone', () => {
    const rs = doc([{ id: 'variety', kind: 'activity-variety', match: { activity: 'game-variety' }, reward: 1 }, { id: 'green-day', kind: 'day-met', reward: 1 }]);
    const out = evaluate({ ...rs, rules: [{ ...rs.rules[0], kind: 'not-built' }, rs.rules[1]] }, { days: days([['2026-09-21', 'met']]) });
    expect(line(out, 'variety')).toMatchObject({ status: 'indeterminate', amount: { silver: 0, gems: 0 } });
    expect(line(out, 'green-day').status).toBe('earned');
  });

  it('a contest reads its tie per currency', () => {
    const rs = doc([
      { id: 'rings', kind: 'ring-contest', tie: { silver: 'split', gems: 'all' }, reward: { silver: 5, gems: 1 } },
      contest({ tie: { silver: 'none' }, reward: { silver: 5, gems: 1 } }),
      contest({ id: 'never', tie: { silver: 'none', gems: 'none' } }),
    ]);
    const out = evaluate(rs, { rings: 9 }, {
      contestClosed: true,
      standings: [{ learnerId: 'kid', rings: 9 }, { learnerId: 'kid-b', rings: 9 }],
      contests: { race: { closed: true, standings: [{ learnerId: 'kid', score: 3 }, { learnerId: 'kid-b', score: 3 }] } },
    });
    expect(line(out, 'rings')).toMatchObject({ status: 'earned', amount: { silver: 2, gems: 1 } });
    expect(line(out, 'race')).toMatchObject({ status: 'earned', amount: { silver: 0, gems: 1 } });
    expect(line(out, 'never')).toMatchObject({ status: 'none', note: 'Tied — this contest pays no tie' });
  });
});

describe('resolveRules — per-learner overrides, most specific wins', () => {
  const rs = ruleset([
    { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
    { id: 'contest', kind: 'ring-contest', reward: { silver: 5, gems: 1 } },
  ], { little: { multiplier: 2, rules: { korean: { reward: 3 }, contest: { disabled: true } } } });

  it('a learner with no overrides gets the household rules at ×1', () => {
    expect(resolveRules(rs, 'big').map((r) => [r.id, r.reward.silver, r.multiplier, r.disabled])).toEqual([
      ['korean', 2, 1, false], ['contest', 5, 1, false],
    ]);
  });
  it('an override replaces the reward, sets the multiplier and can disable a rule', () => {
    expect(resolveRules(rs, 'little').map((r) => [r.id, r.reward.silver, r.multiplier, r.disabled])).toEqual([
      ['korean', 3, 2, false], ['contest', 5, 2, true],
    ]);
  });
});

describe('withUserOverride — one learner\'s rates, returned as a new validated ruleset', () => {
  const base = ruleset([{ id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 }]);

  it('sets a reward and a multiplier without touching the household rule', () => {
    const next = withUserOverride(base, 'little', { multiplier: 2, rules: { korean: { reward: 3 } } });
    expect(next.users.little).toEqual({ multiplier: 2, rules: { korean: { reward: { silver: 3, gems: 0 } } } });
    expect(next.rules[0].reward).toEqual({ silver: 2, gems: 0 });
    expect(base.users).toEqual({});
  });

  it('null clears a rule override; multiplier 1 clears the multiplier; an empty learner disappears', () => {
    const set = withUserOverride(base, 'little', { multiplier: 2, rules: { korean: { reward: 3 } } });
    const cleared = withUserOverride(set, 'little', { multiplier: 1, rules: { korean: null } });
    expect(cleared.users).toEqual({});
  });

  it('disabled:false is not an override — the rule stays on the household rate', () => {
    const next = withUserOverride(base, 'little', { rules: { korean: { disabled: false } } });
    expect(next.users).toEqual({});
  });

  it('refuses a bad value through the same validation', () => {
    expect(() => withUserOverride(base, 'little', { rules: { korean: { reward: -1 } } })).toThrow(/reward/);
    expect(() => withUserOverride(base, 'little', { rules: { nope: { reward: 1 } } })).toThrow(/nope/);
    expect(() => withUserOverride(base, '', {})).toThrow(/learnerId/);
  });
});

describe('evaluateEarnings — school kinds', () => {
  it('section-day pays each day the subject was served, whatever else happened ("no matter what")', () => {
    const rs = ruleset([{ id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 }]);
    const out = evaluate(rs, { sectionDays: [
      ...sections('language', [['2026-09-21', 'served'], ['2026-09-22', 'obligated'], ['2026-09-26', 'served']]),
      ...sections('math', [['2026-09-21', 'served']]),
    ] });
    expect(line(out, 'korean')).toMatchObject({ status: 'earned', count: 2, amount: { silver: 4, gems: 0 } });
    expect(line(out, 'korean').evidence.map((e) => e.day)).toEqual(['2026-09-21', '2026-09-22', '2026-09-26']);
    expect(out.totals).toEqual({ silver: 4, gems: 0, pearls: 0 });
  });

  it('section-week pays once when every obligated day was served (weekly_satisfied counts), nothing when one was missed', () => {
    const rs = ruleset([{ id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 }]);
    const done = evaluate(rs, { week: { weekId: WEEK.from, state: 'met', open: false }, sectionDays: sections('scripture', [
      ['2026-09-21', 'served'], ['2026-09-22', 'excused', 'weekly_satisfied'], ['2026-09-23', 'served'], ['2026-09-26', 'excused', 'not_a_school_day'],
    ]) });
    expect(line(done, 'scripture')).toMatchObject({ status: 'earned', count: 1, amount: { silver: 5, gems: 0 } });
    const missed = evaluate(rs, { week: { weekId: WEEK.from, state: 'partial', open: false }, sectionDays: sections('scripture', [
      ['2026-09-21', 'served'], ['2026-09-22', 'obligated'],
    ]) });
    expect(line(missed, 'scripture')).toMatchObject({ status: 'none', amount: { silver: 0, gems: 0 } });
    expect(line(missed, 'scripture').note).toMatch(/2026-09-22/);
  });

  it('section-week is pending, not lost, while the week is still open', () => {
    const rs = ruleset([{ id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 }]);
    // Wednesday: Friday has not passed, so Tuesday's gap reads "still to do".
    const out = evaluate(rs, { week: { weekId: WEEK.from, state: 'partial', open: true }, sectionDays: sections('scripture', [['2026-09-21', 'served'], ['2026-09-22', 'obligated']]) }, { today: '2026-09-23' });
    expect(line(out, 'scripture').status).toBe('pending');
    // Saturday morning, the teacher needs to see WHICH day is missing, not just "still going".
    expect(line(out, 'scripture').note).toMatch(/2026-09-22/);
  });

  it('a week where the subject was never served pays nothing', () => {
    const rs = ruleset([{ id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 }]);
    const out = evaluate(rs, { week: { weekId: WEEK.from, state: 'exempt', open: false }, sectionDays: sections('scripture', [['2026-09-26', 'excused', 'not_a_school_day']]) });
    expect(line(out, 'scripture').status).toBe('none');
  });

  it('a faulted day makes an otherwise-empty line indeterminate, never a silent zero', () => {
    const rs = ruleset([{ id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 }]);
    const out = evaluate(rs, { sectionDays: sections('language', [['2026-09-21', 'faulted', 'program_unavailable']]) });
    expect(line(out, 'korean')).toMatchObject({ status: 'indeterminate', amount: { silver: 0, gems: 0 } });
  });

  it('day-met pays each green day; week-met pays silver and a gem', () => {
    const rs = ruleset([
      { id: 'green-day', kind: 'day-met', reward: 1 },
      { id: 'green-week', kind: 'week-met', reward: { silver: 5, gems: 1 } },
    ]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met'], ['2026-09-26', 'exempt']]),
      week: { weekId: WEEK.from, state: 'met', open: false },
    });
    expect(line(out, 'green-day')).toMatchObject({ status: 'earned', count: 5, amount: { silver: 5, gems: 0 } });
    expect(line(out, 'green-week')).toMatchObject({ status: 'earned', count: 1, amount: { silver: 5, gems: 1 } });
    expect(out.totals).toEqual({ silver: 10, gems: 1, pearls: 0 });
  });

  // 2026-09-26, on real data: the term grid's WEEK ROW covers weekly-cadence
  // work only — a learner with none reads `exempt / no_weekly_work` even when
  // every day was green. A green week is every study day green AND the
  // weekly row satisfied (taxonomy §5), so week-met folds the days itself.
  it('week-met is every study day green plus a satisfied weekly row — paid Saturday, not held to Sunday', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: { silver: 5, gems: 1 } }]);
    const allGreen = days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met'], ['2026-09-26', 'exempt', 'not_a_school_day']]);
    const saturday = evaluate(rs, { days: allGreen, week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true } });
    expect(line(saturday, 'green-week')).toMatchObject({ status: 'earned', amount: { silver: 5, gems: 1 } });
    // An unfinished weekly-cadence unit still blocks it.
    const weeklyOpen = evaluate(rs, { days: allGreen, week: { weekId: WEEK.from, state: 'partial', open: false } });
    expect(line(weeklyOpen, 'green-week').status).toBe('none');
  });

  it('week-met: a day that was not green means no green week, and the note names it', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'partial'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'partial'], ['2026-09-25', 'met'], ['2026-09-26', 'met']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    });
    expect(line(out, 'green-week')).toMatchObject({ status: 'none' });
    expect(line(out, 'green-week').note).toMatch(/2026-09-21.*2026-09-24/);
  });

  it('a settled red Monday ends green week on Tuesday', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'none'], ['2026-09-22', 'none']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-22' });
    expect(line(out, 'green-week')).toMatchObject({ status: 'none' });
    expect(line(out, 'green-week').note).toBe('Not green: 2026-09-21');
  });

  it('with no today (a closed week) a non-green day ends green week, not pending', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'none'], ['2026-09-25', 'met'], ['2026-09-26', 'met']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: false },
    }, { today: null });
    expect(line(out, 'green-week')).toMatchObject({ status: 'none', note: 'Not green: 2026-09-24' });
  });

  it('an unsettled red day (today) keeps green week pending', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'none']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-22' });
    expect(line(out, 'green-week').status).toBe('pending');
  });

  it('a past day not worked out yet never ends green week early', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'unknown', 'pending'], ['2026-09-22', 'met']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-23' });
    expect(line(out, 'green-week').status).toBe('indeterminate');
  });

  it('all green so far stays pending mid-week', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'none']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-23' });
    expect(line(out, 'green-week').status).toBe('pending');
  });

  it('a week cannot pay before its Friday: all-green-so-far on a Wednesday is pending', () => {
    const rs = ruleset([
      { id: 'green-week', kind: 'week-met', reward: 5 },
      { id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 },
    ]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met']]),
      sectionDays: sections('scripture', [['2026-09-21', 'served'], ['2026-09-22', 'served'], ['2026-09-23', 'served']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-23' });
    expect(line(out, 'green-week').status).toBe('pending');
    expect(line(out, 'scripture').status).toBe('pending');
  });

  // Fable review 2026-09-26: today's row is LIVE — a Friday row exists at
  // 04:01 Friday with nothing done yet. It is still to do, not missed.
  it('Friday morning: today\'s unfinished work is pending, not lost', () => {
    const rs = ruleset([
      { id: 'green-week', kind: 'week-met', reward: 5 },
      { id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 },
    ]);
    const out = evaluate(rs, {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'none']]),
      sectionDays: sections('scripture', [['2026-09-21', 'served'], ['2026-09-22', 'served'], ['2026-09-23', 'served'], ['2026-09-24', 'served'], ['2026-09-25', 'obligated']]),
      week: { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true },
    }, { today: '2026-09-25' });
    expect(line(out, 'scripture')).toMatchObject({ status: 'pending' });
    expect(line(out, 'scripture').note).toMatch(/today/i);
    expect(line(out, 'green-week').status).toBe('pending');
  });

  it('Saturday morning, a learner with Saturday work: the week waits for today, and pays once it is done', () => {
    const rs = ruleset([
      { id: 'green-week', kind: 'week-met', reward: 5 },
      { id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 },
    ]);
    const week = { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true };
    const monFri = [['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met']];
    const scriptureMonFri = monFri.map(([d]) => [d, 'served']);
    const morning = evaluate(rs, {
      days: days([...monFri, ['2026-09-26', 'partial']]),
      sectionDays: sections('scripture', [...scriptureMonFri, ['2026-09-26', 'obligated']]),
      week,
    });
    expect(line(morning, 'scripture').status).toBe('pending');
    expect(line(morning, 'green-week').status).toBe('pending');
    const done = evaluate(rs, {
      days: days([...monFri, ['2026-09-26', 'met']]),
      sectionDays: sections('scripture', [...scriptureMonFri, ['2026-09-26', 'served']]),
      week,
    });
    // Green Week pays Saturday; the weekly Scripture coin counts all seven
    // days, so with Saturday scripture asked it waits for Sunday.
    expect(line(done, 'scripture').status).toBe('pending');
    expect(line(done, 'green-week').status).toBe('earned');
    const sunday = evaluate(rs, {
      days: days([...monFri, ['2026-09-26', 'met'], ['2026-09-27', 'met']]),
      sectionDays: sections('scripture', [...scriptureMonFri, ['2026-09-26', 'served'], ['2026-09-27', 'served']]),
      week,
    }, { today: '2026-09-27' });
    expect(line(sunday, 'scripture').status).toBe('earned');
  });

  it('a day the grid has not worked out yet: section-day says so, section-week cannot pay on it', () => {
    const rs = ruleset([
      { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
      { id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 },
    ]);
    const facts = {
      days: days([['2026-09-21', 'met'], ['2026-09-22', 'unknown', 'pending'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met']]),
      sectionDays: [
        ...sections('language', [['2026-09-21', 'served'], ['2026-09-23', 'served'], ['2026-09-24', 'served'], ['2026-09-25', 'served']]),
        ...sections('scripture', [['2026-09-21', 'served'], ['2026-09-23', 'served'], ['2026-09-24', 'served'], ['2026-09-25', 'served']]),
      ],
      week: { weekId: WEEK.from, state: 'exempt', open: true },
    };
    const out = evaluate(rs, facts);
    expect(line(out, 'korean')).toMatchObject({ status: 'earned', count: 4 });
    expect(line(out, 'korean').note).toMatch(/not worked out/);
    expect(line(out, 'scripture').status).toBe('indeterminate');
  });

  it('a week that has not started yet is pending, never "not on the plan"', () => {
    const rs = ruleset([{ id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 }, { id: 'green-day', kind: 'day-met', reward: 1 }]);
    const out = evaluate(rs, {}, { today: '2026-09-18' });
    expect(out.lines.map((l) => [l.ruleId, l.status])).toEqual([['korean', 'pending'], ['green-day', 'pending']]);
    expect(line(out, 'korean').note).toMatch(/not started/i);
  });

  it('a week outside the school term says so instead of "not on the plan"', () => {
    const rs = ruleset([{ id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 }]);
    const out = evaluate(rs, {}, { unavailable: { school: 'outside-term' } });
    expect(line(out, 'korean')).toMatchObject({ status: 'indeterminate' });
    expect(line(out, 'korean').note).toMatch(/outside the school term/i);
  });

  it('a subject week where every day was excused reads "not on the plan", like section-day', () => {
    const rs = ruleset([{ id: 'scripture', kind: 'section-week', match: { subject: 'scripture' }, reward: 5 }]);
    const out = evaluate(rs, { week: { weekId: WEEK.from, state: 'exempt', open: false }, sectionDays: sections('scripture', [['2026-09-21', 'excused', 'optional_backlog']]) });
    expect(line(out, 'scripture').note).toBe('Not on the plan this week');
  });

  it('week-met is pending while the week is open and indeterminate when the week is unknown', () => {
    const rs = ruleset([{ id: 'green-week', kind: 'week-met', reward: 5 }]);
    expect(line(evaluate(rs, { days: days([['2026-09-21', 'met']]), week: { weekId: WEEK.from, state: 'partial', open: true } }), 'green-week').status).toBe('pending');
    expect(line(evaluate(rs, { days: days([['2026-09-21', 'met']]), week: { weekId: WEEK.from, state: 'unknown', open: false } }), 'green-week').status).toBe('indeterminate');
    expect(line(evaluate(rs, { days: days([['2026-09-21', 'unknown', 'pending']]), week: { weekId: WEEK.from, state: 'exempt', open: false } }), 'green-week').status).toBe('indeterminate');
    expect(line(evaluate(rs, { week: null }), 'green-week').status).toBe('indeterminate');
  });

  it('unit pays each served unit matching the selector (subject, course, unit prefix)', () => {
    const rs = ruleset([{ id: 'math-units', kind: 'unit', match: { courseId: 'elementary-math-2-3' }, reward: 1 }]);
    const out = evaluate(rs, { units: [
      { day: '2026-09-21', unitId: 'em23-03-01', subject: 'math', courseId: 'elementary-math-2-3' },
      { day: '2026-09-22', unitId: 'em23-03-02', subject: 'math', courseId: 'elementary-math-2-3' },
      { day: '2026-09-22', unitId: 'atlas-1', subject: 'civilization', courseId: 'young-peoples-atlas-us' },
    ] });
    expect(line(out, 'math-units')).toMatchObject({ status: 'earned', count: 2, amount: { silver: 2, gems: 0 } });
  });

  it('unit pays nothing for a failed worksheet, and once for a unit retaken until it passed (2026-10-28)', () => {
    const rs = ruleset([{ id: 'worksheet-done', kind: 'unit', match: {}, reward: 1 }]);
    const out = evaluate(rs, { units: [
      { day: '2026-10-26', unitId: 'atlas-us-p080-new-mexico', result: 'needs_remediation' },
      { day: '2026-10-28', unitId: 'atlas-us-p080-new-mexico', result: 'passed' },
      { day: '2026-10-26', unitId: 'cfm-w44-d1-jeremiah-31', result: 'passed' },
      { day: '2026-10-27', unitId: 'atlas-us-p104-texas', result: 'failed' },
      { day: '2026-10-27', unitId: 'em23-01', result: null },
    ] }, { windows: { school: { from: '2026-10-26', to: '2026-11-01' } }, today: '2026-10-29' });
    const worksheets = line(out, 'worksheet-done');
    expect(worksheets).toMatchObject({ status: 'earned', count: 3, amount: { silver: 3, gems: 0 } });
    expect(worksheets.evidence.map((e) => [e.unitId, e.day])).toEqual([
      ['cfm-w44-d1-jeremiah-31', '2026-10-26'], ['em23-01', '2026-10-27'], ['atlas-us-p080-new-mexico', '2026-10-28'],
    ]);
  });

  it('when School evidence is unavailable, every school line is indeterminate — never "not done"', () => {
    const rs = ruleset([
      { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
      { id: 'green-day', kind: 'day-met', reward: 1 },
      { id: 'units', kind: 'unit', reward: 1 },
    ]);
    const out = evaluate(rs, {}, { unavailable: { school: true } });
    expect(out.lines.map((l) => [l.ruleId, l.status])).toEqual([['korean', 'indeterminate'], ['green-day', 'indeterminate'], ['units', 'indeterminate']]);
    expect(line(out, 'korean').note).toMatch(/School/);
  });

  it('effective dates scope a rule; outside them it is not listed', () => {
    const rs = ruleset([{ id: 'green-day', kind: 'day-met', reward: 1, effective: { from: '2026-09-23' } }]);
    const out = evaluate(rs, { days: days([['2026-09-21', 'met'], ['2026-09-23', 'met']]) });
    expect(line(out, 'green-day').count).toBe(1);
    const later = ruleset([{ id: 'green-day', kind: 'day-met', reward: 1, effective: { from: '2026-10-01' } }]);
    expect(evaluate(later, { days: days([['2026-09-21', 'met']]) }).lines).toEqual([]);
  });
});

describe('evaluateEarnings — rings', () => {
  const rings = ruleset([
    { id: 'rings', kind: 'ring-threshold', rate: { rings: 1, silver: 1 }, thresholds: [{ at: 20, reward: 5 }, { at: 40, reward: { silver: 10, gems: 1 } }] },
    { id: 'contest', kind: 'ring-contest', tie: 'all', reward: { silver: 5, gems: 1 } },
  ]);

  it('ring-threshold pays per ring plus each threshold crossed, and names the next one', () => {
    const out = evaluate(rings, { rings: 23 });
    expect(line(out, 'rings')).toMatchObject({ status: 'earned', count: 23, amount: { silver: 28, gems: 0 } });
    expect(line(out, 'rings').note).toMatch(/17 more to 40/);
  });

  it('the rate is a ratio: 1 silver per 100 rings pays whole hundreds only', () => {
    const rs = ruleset([{ id: 'rings', kind: 'ring-threshold', rate: { rings: 100, silver: 1 }, thresholds: [] }]);
    expect(line(evaluate(rs, { rings: 1462 }), 'rings')).toMatchObject({ status: 'earned', amount: { silver: 14, gems: 0 } });
    expect(line(evaluate(rs, { rings: 99 }), 'rings')).toMatchObject({ status: 'none', amount: { silver: 0, gems: 0 } });
  });

  it('refuses a ratio with zero rings', () => {
    expect(() => ruleset([{ id: 'rings', kind: 'ring-threshold', rate: { rings: 0, silver: 1 } }])).toThrow(/rate/);
  });

  it('with no ring rate and no thresholds, says so rather than "not this week"', () => {
    const rs = ruleset([{ id: 'rings', kind: 'ring-threshold', rate: { rings: 100, silver: 0 }, thresholds: [] }]);
    expect(line(evaluate(rs, { rings: 300 }), 'rings')).toMatchObject({ status: 'none', note: 'No ring rate set' });
  });

  it('the ring lines key their period on the school Monday, whatever the award week\'s UTC instant', () => {
    const rs = ruleset([{ id: 'rings', kind: 'ring-threshold', rate: { rings: 1, silver: 1 } }]);
    // East of UTC, Monday 04:00 local is Sunday in UTC.
    const out = evaluate(rs, { rings: 3 }, { windows: { school: WEEK, rings: { from: '2026-09-20T18:00:00.000Z', to: '2026-09-26T03:00:00.000Z' } } });
    expect(line(out, 'rings').ref).toBe('earn:kid:rings:2026-09-21:on-time');
  });

  it('rings unavailable → indeterminate', () => {
    expect(line(evaluate(rings, { rings: null }), 'rings').status).toBe('indeterminate');
  });

  it('the contest is pending with a leader mark before Saturday noon, and pays the leader after', () => {
    const standings = [{ learnerId: 'kid', rings: 23 }, { learnerId: 'sib', rings: 11 }];
    const open = evaluate(rings, { rings: 23 }, { standings });
    expect(line(open, 'contest')).toMatchObject({ status: 'pending', leader: true, amount: { silver: 5, gems: 1 } });
    expect(open.totals).toEqual({ silver: 28, gems: 0, pearls: 0 });
    expect(open.pending).toEqual({ silver: 5, gems: 1, pearls: 0 });
    const closed = evaluate(rings, { rings: 23 }, { standings, contestClosed: true });
    expect(line(closed, 'contest')).toMatchObject({ status: 'earned', leader: true });
    expect(closed.totals).toEqual({ silver: 33, gems: 1, pearls: 0 });
  });

  it('never ranks: a non-leader gets none and the line names no position', () => {
    const out = evaluate(rings, { rings: 11 }, { standings: [{ learnerId: 'kid', rings: 11 }, { learnerId: 'sib', rings: 23 }], contestClosed: true });
    expect(line(out, 'contest')).toMatchObject({ status: 'none', leader: false });
    expect(JSON.stringify(line(out, 'contest'))).not.toMatch(/rank|place|position|second|last/i);
  });

  it('a tie follows the rule: all winners, split, or nobody', () => {
    const standings = [{ learnerId: 'kid', rings: 20 }, { learnerId: 'sib', rings: 20 }];
    const tie = (t) => ruleset([{ id: 'contest', kind: 'ring-contest', tie: t, reward: { silver: 6, gems: 1 } }]);
    expect(line(evaluate(tie('all'), { rings: 20 }, { standings, contestClosed: true }), 'contest').amount).toEqual({ silver: 6, gems: 1, pearls: 0 });
    expect(line(evaluate(tie('split'), { rings: 20 }, { standings, contestClosed: true }), 'contest').amount).toEqual({ silver: 3, gems: 0, pearls: 0 });
    expect(line(evaluate(tie('none'), { rings: 20 }, { standings, contestClosed: true }), 'contest').status).toBe('none');
  });

  it('nobody leads a week with no rings', () => {
    const out = evaluate(rings, { rings: 0 }, { standings: [{ learnerId: 'kid', rings: 0 }, { learnerId: 'sib', rings: 0 }], contestClosed: true });
    expect(line(out, 'contest')).toMatchObject({ status: 'none', leader: false });
  });
});

describe('evaluateEarnings — per-learner pricing and refs', () => {
  const rs = ruleset([
    { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
    { id: 'contest', kind: 'ring-contest', reward: { silver: 5, gems: 1 } },
  ], { kid: { multiplier: 1.5, rules: { korean: { reward: 3 }, contest: { disabled: true } } } });

  it('the multiplier scales silver (rounded), never gems; a disabled rule is listed as disabled and pays nothing', () => {
    const out = evaluate(rs, { sectionDays: sections('language', [['2026-09-21', 'served']]) });
    expect(line(out, 'korean')).toMatchObject({ amount: { silver: 5, gems: 0 }, priced: { revision: 4, reward: { silver: 3, gems: 0 }, multiplier: 1.5 } });
    expect(line(out, 'contest')).toMatchObject({ status: 'disabled', amount: { silver: 0, gems: 0 } });
  });

  it('the ref is learner + rule + period + timeliness — never the revision, so a rate edit cannot pay a week twice', () => {
    const out = evaluate(rs, { sectionDays: sections('language', [['2026-09-21', 'served']]) });
    expect(line(out, 'korean').ref).toBe(earningRef({ learnerId: 'kid', ruleId: 'korean', period: WEEK.from }));
    expect(line(out, 'korean').ref).toBe('earn:kid:korean:2026-09-21:on-time');
    // The payout stamps the line's timeliness on the ledger entry; it is the ref's last part.
    expect(line(out, 'korean').timeliness).toBe('on-time');
    expect(line(out, 'korean').evidence[0].ref).toBe('earn:kid:korean:2026-09-21:on-time');
    const bumped = evaluate({ ...rs, revision: 9 }, { sectionDays: sections('language', [['2026-09-21', 'served']]) });
    expect(line(bumped, 'korean').ref).toBe(line(out, 'korean').ref);
    expect(out.rulesRevision).toBe(4);
  });

  it('echoes both windows, the currency, and the learner\'s multiplier (an editor shows it)', () => {
    const out = evaluate(rs, {});
    expect(out).toMatchObject({ learnerId: 'kid', currency: 'silver', multiplier: 1.5, windows: { school: WEEK, rings: RINGS_WEEK } });
    expect(evaluateEarnings({ ruleset: rs, learnerId: 'other', facts: {}, windows: { school: WEEK, rings: RINGS_WEEK } }).multiplier).toBe(1);
  });
});

const debriefs = (list) => list.map(([day, state, timeliness = 'on-time', substantive = false, quizPassed = false]) =>
  ({ day, state, timeliness, substantive, quiz: { right: quizPassed ? 2 : 0, graded: 2 }, quizPassed }));
const DEBRIEF_RULES = [
  { id: 'debrief-done', kind: 'debrief-day', match: { criterion: 'completed' }, reward: 2 },
  { id: 'debrief-substantive', kind: 'debrief-day', match: { criterion: 'substantive' }, reward: 1 },
  { id: 'debrief-quiz', kind: 'debrief-day', match: { criterion: 'quiz-passed' }, reward: 1 },
  { id: 'debrief-week', kind: 'debrief-week', reward: { silver: 5, gems: 1 } },
];

describe('debrief kinds', () => {
  it('prices completed, substantive and quiz per day; late pays completion and quiz only', () => {
    const out = evaluate(ruleset(DEBRIEF_RULES), { debriefs: debriefs([
      ['2026-09-21', 'completed', 'on-time', true, true],
      ['2026-09-22', 'completed', 'late', false, true],
      ['2026-09-23', 'rejected', 'on-time', true, true],
    ]) });
    expect(line(out, 'debrief-done')).toMatchObject({ status: 'earned', count: 2, amount: { silver: 4, gems: 0 } });
    expect(line(out, 'debrief-substantive')).toMatchObject({ count: 1 });
    expect(line(out, 'debrief-quiz')).toMatchObject({ count: 2 });
  });
  it('week pays when every owed day is completed (late counts) or excused', () => {
    const rs = ruleset(DEBRIEF_RULES);
    const full = debriefs([['2026-09-21', 'completed'], ['2026-09-22', 'completed', 'late'], ['2026-09-23', 'excused'], ['2026-09-24', 'completed'], ['2026-09-25', 'completed']]);
    expect(line(evaluate(rs, { debriefs: full }, { today: '2026-09-27' }), 'debrief-week')).toMatchObject({ status: 'earned', amount: { silver: 5, gems: 1 } });
  });
  it('week is pending until Friday grace closes (end of Saturday)', () => {
    const rs = ruleset(DEBRIEF_RULES);
    const rows = debriefs([['2026-09-21', 'completed'], ['2026-09-22', 'completed'], ['2026-09-23', 'completed'], ['2026-09-24', 'completed'], ['2026-09-25', 'open']]);
    expect(line(evaluate(rs, { debriefs: rows }, { today: '2026-09-26' }), 'debrief-week').status).toBe('pending');
    expect(line(evaluate(rs, { debriefs: debriefs([['2026-09-21', 'missed'], ['2026-09-22', 'completed']]) }, { today: '2026-09-27' }), 'debrief-week').status).toBe('none');
  });
  it('rejected blocks the week; an unknown day makes lines indeterminate', () => {
    const rs = ruleset(DEBRIEF_RULES);
    expect(line(evaluate(rs, { debriefs: debriefs([['2026-09-21', 'rejected'], ['2026-09-22', 'completed']]) }, { today: '2026-09-27' }), 'debrief-week').status).toBe('none');
    const unk = evaluate(rs, { debriefs: debriefs([['2026-09-21', 'unknown']]) });
    expect(line(unk, 'debrief-done').status).toBe('indeterminate');
    expect(line(unk, 'debrief-week').status).toBe('indeterminate');
  });
  it('an all-excused week pays no week bonus (excused only does not block); one completed day is enough', () => {
    const rs = ruleset(DEBRIEF_RULES);
    const allExcused = debriefs([['2026-09-21', 'excused'], ['2026-09-22', 'excused'], ['2026-09-23', 'excused']]);
    expect(line(evaluate(rs, { debriefs: allExcused }, { today: '2026-09-27' }), 'debrief-week')).toMatchObject({ status: 'none', amount: { silver: 0, gems: 0 }, note: 'No debriefs done this week' });
    const oneDone = debriefs([['2026-09-21', 'excused'], ['2026-09-22', 'completed'], ['2026-09-23', 'excused']]);
    expect(line(evaluate(rs, { debriefs: oneDone }, { today: '2026-09-27' }), 'debrief-week').status).toBe('earned');
    const stillOpen = debriefs([['2026-09-21', 'excused'], ['2026-09-22', 'open']]);
    expect(line(evaluate(rs, { debriefs: stillOpen }, { today: '2026-09-22' }), 'debrief-week').status).toBe('pending');
  });
  it('a learner with no debrief facts earns nothing and is not indeterminate', () => {
    expect(line(evaluate(ruleset(DEBRIEF_RULES), {}), 'debrief-done')).toMatchObject({ status: 'none', count: 0 });
  });
  it('per-day refs carry timeliness', () => {
    const out = evaluate(ruleset(DEBRIEF_RULES), { debriefs: debriefs([['2026-09-22', 'completed', 'late']]) });
    expect(line(out, 'debrief-done').evidence[0].ref).toBe('earn:kid:debrief-done:2026-09-22:late');
  });
  it('teachable criterion validates and pays per completed teachable row', () => {
    const rs = ruleset([{ id: 'debrief-teach', kind: 'debrief-day', match: { criterion: 'teachable' }, reward: { silver: 1 } }]);
    const rows = debriefs([['2026-09-21', 'completed'], ['2026-09-22', 'completed'], ['2026-09-23', 'open']]).map((r, i) => ({ ...r, teachable: i !== 1 }));
    expect(line(evaluate(rs, { debriefs: rows }), 'debrief-teach')).toMatchObject({ count: 1, amount: { silver: 1, gems: 0 } });
    expect(() => ruleset([{ id: 'x', kind: 'debrief-day', match: { criterion: 'bogus' }, reward: 1 }])).toThrow(/criterion/);
  });
  it('validation: debrief-day needs a known criterion', () => {
    expect(() => ruleset([{ id: 'x', kind: 'debrief-day', match: { criterion: 'vibes' }, reward: 1 }])).toThrow(/criterion/);
  });
});

describe('green week and debrief week count their days (a segmented gem)', () => {
  const green = ruleset([{ id: 'green-week', kind: 'week-met', reward: { silver: 5, gems: 1 } }]);
  const openWeek = { weekId: WEEK.from, state: 'exempt', reason: 'no_weekly_work', open: true };
  it('green week: one segment per study day Monday to Friday; a met day fills one', () => {
    const none = evaluate(green, { days: days([['2026-09-21', 'none']]), week: openWeek }, { today: '2026-09-21' });
    expect(line(none, 'green-week')).toMatchObject({ status: 'pending', progress: { have: 0, need: 5 } });
    const two = evaluate(green, { days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'none']]), week: openWeek }, { today: '2026-09-23' });
    expect(line(two, 'green-week')).toMatchObject({ status: 'pending', progress: { have: 2, need: 5 } });
  });
  it('green week: an exempt day drops out; a Saturday that is a study day counts', () => {
    const out = evaluate(green, { days: days([['2026-09-21', 'met'], ['2026-09-22', 'exempt', 'not_a_school_day'], ['2026-09-23', 'met']]), week: openWeek }, { today: '2026-09-23' });
    expect(line(out, 'green-week').progress).toEqual({ have: 2, need: 4 });
    const sat = evaluate(green, { days: days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met'], ['2026-09-26', 'met']]), week: openWeek });
    expect(line(sat, 'green-week')).toMatchObject({ status: 'earned', progress: { have: 6, need: 6 } });
  });
  it('green week: a settled miss ends it (none); all met with the week row met earns it', () => {
    const miss = evaluate(green, { days: days([['2026-09-21', 'met'], ['2026-09-22', 'none'], ['2026-09-23', 'met']]), week: openWeek }, { today: '2026-09-23' });
    expect(line(miss, 'green-week')).toMatchObject({ status: 'none', progress: { have: 2, need: 5 } });
    const all = days([['2026-09-21', 'met'], ['2026-09-22', 'met'], ['2026-09-23', 'met'], ['2026-09-24', 'met'], ['2026-09-25', 'met']]);
    expect(line(evaluate(green, { days: all, week: { weekId: WEEK.from, state: 'met', open: false } }), 'green-week'))
      .toMatchObject({ status: 'earned', progress: { have: 5, need: 5 } });
  });
  it('debrief week: one segment per owed day (excused drop out); completed, late too, fills one', () => {
    const rs = ruleset(DEBRIEF_RULES);
    const rows = debriefs([['2026-09-21', 'completed'], ['2026-09-22', 'completed', 'late'], ['2026-09-23', 'excused'], ['2026-09-24', 'open'], ['2026-09-25', 'open']]);
    expect(line(evaluate(rs, { debriefs: rows }, { today: '2026-09-24' }), 'debrief-week')).toMatchObject({ status: 'pending', progress: { have: 2, need: 4 } });
    const missed = debriefs([['2026-09-21', 'missed'], ['2026-09-22', 'completed']]);
    expect(line(evaluate(rs, { debriefs: missed }, { today: '2026-09-27' }), 'debrief-week')).toMatchObject({ status: 'none', progress: { have: 1, need: 2 } });
    const full = debriefs([['2026-09-21', 'completed'], ['2026-09-22', 'completed'], ['2026-09-23', 'completed'], ['2026-09-24', 'completed'], ['2026-09-25', 'completed']]);
    expect(line(evaluate(rs, { debriefs: full }, { today: '2026-09-27' }), 'debrief-week')).toMatchObject({ status: 'earned', progress: { have: 5, need: 5 } });
  });
});

describe('evaluateEarnings — pearls and shared gems', () => {
  const contest = (id, over = {}) => ({ id, kind: 'ring-contest', tie: { silver: 'split', gems: 'split' }, reward: { silver: 5, gems: 1 }, award: { category: id }, ...over });
  const rings = (n) => Array.from({ length: n }, (_, i) => ({ learnerId: ['kid', 'kid-b', 'kid-c'][i], rings: 20 }));
  const from = (day) => ({ effective: { from: day } });
  // `awardsFrom` is set past validation, so a week before it can be priced under a rule already in force then.
  const priced = (awardsFrom, leaders, extra = {}) => evaluate(
    { ...validateRuleset({ rules: [contest('contest')] }), ...(awardsFrom ? { awardsFrom } : {}) }, { rings: 20 },
    { standings: rings(leaders), contestClosed: true, graceOver: { rings: true, school: true }, ...extra },
  );

  it('a tied gem is held jointly outside personal balances; silver is still floored', () => {
    expect(line(priced(WEEK.from, 1), 'contest').amount).toEqual({ silver: 5, gems: 1, pearls: 0 });
    expect(line(priced(WEEK.from, 2), 'contest')).toMatchObject({ status: 'earned', amount: { silver: 2, gems: 0, pearls: 0 }, sharedGem: true, winners: ['kid', 'kid-b'], decided: false });
    expect(line(priced(WEEK.from, 3), 'contest').amount).toEqual({ silver: 1, gems: 0, pearls: 0 });
  });

  it('a week before awardsFrom, or a file without it, keeps the whole-gem floor', () => {
    expect(line(priced('2026-09-28', 2), 'contest').amount).toEqual({ silver: 2, gems: 0, pearls: 0 });
    expect(line(priced(null, 2), 'contest').amount).toEqual({ silver: 2, gems: 0, pearls: 0 });
    expect(line(priced('2026-09-14', 2), 'contest').amount.gems).toBe(0);
  });

  it('keeps joint wins out of individual totals', () => {
    const rules = [contest('contest', from(WEEK.from)), ...['race', 'reflex-streak'].map((activity) => contest(activity, { kind: 'activity-contest', match: { activity }, ...from(WEEK.from) }))];
    const contests = Object.fromEntries(['race', 'reflex-streak'].map((a) => [a, { closed: true, standings: rings(3).map((s) => ({ learnerId: s.learnerId, score: 1 })) }]));
    const args = { standings: rings(2), contestClosed: true, graceOver: { rings: true, school: true }, contests };
    expect(evaluate(validateRuleset({ rules, awardsFrom: WEEK.from }), { rings: 20 }, args).totals).toEqual({ silver: 4, gems: 0, pearls: 0 });
  });

  it('pays the recorded ring winners once closed, even with no standings', () => {
    const decided = { contest: { winners: ['kid'] } };
    expect(line(priced(WEEK.from, 2, { decided }), 'contest')).toMatchObject({ status: 'earned', count: 20, amount: { gems: 1 }, winners: ['kid'], decided: true });
    expect(line(priced(WEEK.from, 2, { decided, learnerId: 'kid-b' }), 'contest')).toMatchObject({ status: 'none', leader: false, count: 20, decided: true });
    expect(line(priced(WEEK.from, 2, { decided, contestClosed: false }), 'contest')).toMatchObject({ status: 'pending', amount: { gems: 0 }, decided: false });
    expect(line(priced(WEEK.from, 2, { decided, standings: null }), 'contest')).toMatchObject({ status: 'earned', amount: { gems: 1 }, decided: true });
    expect(line(priced(WEEK.from, 2, { standings: null }), 'contest')).toMatchObject({ status: 'indeterminate', winners: [], decided: false });
  });

  it('a week before awardsFrom, or a file without it, has no recorded winners', () => {
    const decided = { contest: { winners: ['kid'] } };
    for (const awardsFrom of [null, '2026-09-28']) {
      expect(line(priced(awardsFrom, 2, { decided }), 'contest')).toMatchObject({ amount: { silver: 2, gems: 0 }, winners: ['kid', 'kid-b'], decided: false });
      expect(line(priced(awardsFrom, 2, { decided, standings: null }), 'contest').status).toBe('indeterminate');
    }
  });

  it('pearls exist only from awardsFrom: before it, or without it, they price as nothing', () => {
    const rules = [
      { id: 'moved', kind: 'ring-days', days: 1, reward: { silver: 2, pearls: 1 } },
      { id: 'rings', kind: 'ring-threshold', thresholds: [{ at: 10, reward: { silver: 1, pearls: 1 } }] },
    ];
    const price = (awardsFrom) => evaluate({ ...validateRuleset({ rules }), awardsFrom }, { rings: 20, ringDays: [{ day: '2026-09-21', rings: 20 }] });
    expect(price(WEEK.from).totals).toEqual({ silver: 3, gems: 0, pearls: 2 });
    for (const awardsFrom of [undefined, '2026-09-28']) {
      const out = price(awardsFrom);
      expect(out.totals).toEqual({ silver: 3, gems: 0, pearls: 0 });
      // What the payout and the sheet price read off the line agrees.
      expect(JSON.stringify(out.lines.map((l) => l.priced))).not.toContain('pearls');
    }
  });

  it('pays and totals pearls, which no multiplier or makeup penalty touches', () => {
    // Past validation: a threshold may not pay a pearl under awardsFrom.
    const rs = { awardsFrom: WEEK.from, ...validateRuleset({
      makeup: { percent: 100 },
      rules: [
        { id: 'korean', kind: 'section-week', match: { subject: 'language' }, reward: { silver: 4, pearls: 1 } },
        { id: 'moved', kind: 'ring-days', days: 1, reward: { pearls: 1 } },
        { id: 'rings', kind: 'ring-threshold', thresholds: [{ at: 10, reward: { pearls: 1 } }, { at: 20, reward: { silver: 1 } }] },
      ],
      users: { kid: { multiplier: 2 } },
    }) };
    const sectionDays = sections('language', [['2026-09-21', 'served']]).map((s) => ({ ...s, timeliness: 'makeup' }));
    const out = evaluate(rs, { sectionDays, rings: 20, ringDays: [{ day: '2026-09-21', rings: 20 }] });
    expect(line(out, 'korean')).toMatchObject({ status: 'earned', amount: { silver: 0, gems: 0, pearls: 1 }, makeup: { deducted: 8 } });
    expect(line(out, 'moved')).toMatchObject({ status: 'earned', amount: { silver: 0, gems: 0, pearls: 1 } });
    expect(line(out, 'rings')).toMatchObject({ status: 'earned', amount: { silver: 2, gems: 0, pearls: 1 } });
    expect(out.totals).toEqual({ silver: 2, gems: 0, pearls: 3 });
    expect(out.pending).toEqual({ silver: 0, gems: 0, pearls: 0 });
  });
});

describe('school activity Silver', () => {
  const day = WEEK.from;
  const run = (subject, programsDone, extra = {}, state = 'served') => evaluate(ruleset([
    { id: 'each', kind: 'school-activity', match: { subject }, reward: 2 },
  ]), { sectionDays: [{ day, state, subject, programsDone }], ...extra }).lines[0];

  it('counts instances even before the section closes and ignores duplicate evidence', () => {
    expect(run('english', ['book-log', 'book-log', 'story-time::a', 'story-time::b'], {}, 'obligated'))
      .toMatchObject({ count: 3, amount: { silver: 6 } });
  });
  it('pays single scripture, leaves worksheets and debrief to their dedicated rules', () => {
    expect(run('scripture', ['gratitude']).count).toBe(1);
    expect(run('scripture', []).count).toBe(1);
    expect(run('math', [], { units: [{ day, subject: 'math', unitId: '1' }] }).count).toBe(0);
    expect(run('writing', ['school-debrief']).count).toBe(0);
    expect(run('writing', ['school-debrief::a', 'printed-activity']).count).toBe(1);
    expect(run('math', [], {}, 'excused').count).toBe(0);
  });
});
