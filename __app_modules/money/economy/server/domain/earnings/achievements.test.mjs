// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { validateRuleset, evaluateEarnings, buildRewardsBoard } from './index.mjs';
import { payoutMeta } from '../../application/PayoutService.mjs';

const WEEK = { from: '2026-11-02', to: '2026-11-08' };
const RINGS_WEEK = { from: '2026-11-02T12:00:00.000Z', to: '2026-11-07T20:00:00.000Z' };
const ruleset = (rules, extra = {}) => validateRuleset({ revision: 6, rules, ...extra });
/** What a rule that pays a gem or a pearl also needs under `awardsFrom`. */
const award = (category) => ({ effective: { from: WEEK.from }, award: { category } });
const line = (out, id) => out.lines.find((l) => l.ruleId === id);

function evaluate(rs, achievements, extra = {}) {
  return evaluateEarnings({
    ruleset: rs, learnerId: 'kid',
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, achievements },
    windows: { school: WEEK, rings: RINGS_WEEK }, today: '2026-11-04', ...extra,
  });
}

describe('validation', () => {
  it('needs an activity the kind knows, and checks days, cap and tie', () => {
    expect(() => ruleset([{ id: 'x', kind: 'activity-days', reward: 1 }])).toThrow(/activity/);
    expect(() => ruleset([{ id: 'x', kind: 'milestone', match: { activity: 'card-goal' }, reward: 1 }])).toThrow(/activity/);
    expect(() => ruleset([{ id: 'x', kind: 'activity-days', match: { activity: 'card-goal' }, days: 9, reward: 1 }])).toThrow(/days/);
    expect(() => ruleset([{ id: 'x', kind: 'milestone', match: { activity: 'race-pb' }, cap: { count: 0 }, reward: 1 }])).toThrow(/cap/);
    expect(() => ruleset([{ id: 'x', kind: 'activity-contest', match: { activity: 'race' }, tie: 'coin', reward: 1 }])).toThrow(/tie/);
    const rs = ruleset([
      { id: 'a', kind: 'activity-days', match: { activity: 'card-goal' }, reward: { gems: 1 } },
      { id: 'b', kind: 'milestone', match: { activity: 'race-pb' }, cap: { count: 2 }, reward: { gems: 1 } },
    ]);
    expect(rs.rules[0]).toMatchObject({ days: 4, match: { activity: 'card-goal' } });
    expect(rs.rules[1].cap).toEqual({ per: 'week', count: 2 });
  });
  it('knows the score, level and medallion contests, and a whole piano piece', () => {
    const contests = ['race', 'ring-improved', 'reflex-streak', 'glider-score', 'invaders-score', 'chess-level', 'checkers-level', 'connect-four-level', 'tiles-2048-score', 'medallions-bronze', 'medallions-silver', 'medallions-gold', 'tetris-score', 'space-invaders-score', 'hero-score', 'side-scroller-score', 'flashcards-score'];
    for (const activity of contests) expect(() => ruleset([{ id: 'x', kind: 'activity-contest', match: { activity }, reward: 1 }]), activity).not.toThrow();
    expect(() => ruleset([{ id: 'x', kind: 'milestone', match: { activity: 'piano-whole-piece' }, reward: 1 }])).not.toThrow();
  });
});

describe('activity-days', () => {
  const rs = ruleset([{ id: 'cards', kind: 'activity-days', match: { activity: 'card-goal' }, days: 3, reward: { gems: 1 } }]);
  it('earns at the count, counting each day once', () => {
    const out = evaluate(rs, { days: { 'card-goal': ['2026-11-02', '2026-11-03', '2026-11-03', '2026-11-04'] }, milestones: {} });
    expect(line(out, 'cards')).toMatchObject({ status: 'earned', count: 1, amount: { gems: 1 }, progress: { have: 3, need: 3 } });
  });
  it('pending in the week, none once it is over short, indeterminate when unreadable', () => {
    const facts = { days: { 'card-goal': ['2026-11-02'] }, milestones: {} };
    expect(line(evaluate(rs, facts), 'cards')).toMatchObject({ status: 'pending', note: '1 of 3 days' });
    expect(line(evaluate(rs, facts, { today: '2026-11-09' }), 'cards').status).toBe('none');
    expect(line(evaluate(rs, null), 'cards').status).toBe('indeterminate');
    expect(line(evaluate(rs, { days: {}, milestones: {}, unavailable: ['card-goal'] }), 'cards').status).toBe('indeterminate');
  });
});

describe('milestone', () => {
  const rs = ruleset([
    { id: 'levels', kind: 'milestone', match: { activity: 'board-game-level' }, reward: { gems: 1 }, effective: { from: '2026-11-03' } },
    { id: 'pb', kind: 'milestone', match: { activity: 'race-pb' }, cap: { count: 2 }, reward: { gems: 1 } },
  ]);
  const facts = {
    days: {},
    milestones: {
      'board-game-level': [
        { key: 'chess:4', day: '2026-11-02', label: 'Chess level 4' }, // before effective.from: never pays
        { key: 'chess:5', day: '2026-11-04', label: 'Chess level 5' },
        { key: 'chess:5', day: '2026-11-04', label: 'Chess level 5' }, // repeated key counts once
      ],
      'race-pb': [
        { key: 'c1', day: '2026-11-04', label: 'Hill' }, { key: 'c2', day: '2026-11-02', label: 'Flat' }, { key: 'c3', day: '2026-11-03', label: 'Loop' },
      ],
    },
  };
  it('pays one per new milestone, dated, deduplicated, inside effective', () => {
    expect(line(evaluate(rs, facts), 'levels')).toMatchObject({ status: 'earned', count: 1, amount: { gems: 1 } });
  });
  it('caps per week, oldest first, and says how many were over', () => {
    const l = line(evaluate(rs, facts), 'pb');
    expect(l).toMatchObject({ status: 'earned', count: 2, amount: { gems: 2 }, note: 'Weekly limit reached (1 more)' });
    expect(l.evidence.map((e) => [e.key, e.state])).toEqual([['c2', 'paid'], ['c3', 'paid'], ['c1', 'over-cap']]);
    expect(payoutMeta(l).items).toEqual(['Flat', 'Loop']);
  });
  it('none when nothing new', () => {
    expect(line(evaluate(rs, { days: {}, milestones: {} }), 'levels')).toMatchObject({ status: 'none', note: 'None this week' });
  });
});

describe('activity-contest', () => {
  const rs = ruleset([{ id: 'race', kind: 'activity-contest', match: { activity: 'race' }, reward: { gems: 1 } }]);
  const contests = (closed, standings) => ({ race: { closed, standings } });
  it('leads while open, wins once closed; zero never leads; unreadable is indeterminate', () => {
    const s = [{ learnerId: 'kid', score: 30 }, { learnerId: 'sib', score: 20 }];
    expect(line(evaluate(rs, null, { contests: contests(false, s) }), 'race')).toMatchObject({ status: 'pending', leader: true });
    expect(line(evaluate(rs, null, { contests: contests(true, s) }), 'race')).toMatchObject({ status: 'earned', amount: { gems: 1 } });
    expect(line(evaluate(rs, null, { contests: contests(true, [{ learnerId: 'kid', score: 0 }]) }), 'race')).toMatchObject({ status: 'none', leader: false });
    expect(line(evaluate(rs, null, { contests: null }), 'race').status).toBe('indeterminate');
  });
  it('shows on the board as a contest row: leading, then won', () => {
    const week = (closed) => ({
      windows: { school: WEEK }, learners: [{ ...evaluate(rs, null, { contests: contests(closed, [{ learnerId: 'kid', score: 5 }]) }), learnerName: 'Kid' }],
    });
    const open = buildRewardsBoard({ ruleset: rs, week: week(false) });
    expect(open.rewards.gems[0]).toMatchObject({ id: 'race', state: 'leading', holders: ['kid'] });
    expect(open.rewards.personal.kid.gems).toEqual([]);
    expect(buildRewardsBoard({ ruleset: rs, week: week(true) }).rewards.personal.kid.gems).toEqual(['race']);
  });
});

describe('a Reflex Ball streak contest', () => {
  const rs = ruleset([{ id: 'reflex-streak', label: 'Longest Reflex Ball streak', kind: 'activity-contest', match: { activity: 'reflex-streak' }, reward: { gems: 1 } }]);
  const board = (closed, standings) => {
    const contests = { 'reflex-streak': { closed, standings } };
    const learners = ['kid', 'sib'].map((learnerId) => ({ ...evaluate(rs, null, { learnerId, contests }), learnerName: learnerId }));
    return buildRewardsBoard({ ruleset: rs, week: { windows: { school: WEEK }, learners } });
  };
  const row = (learnerId, value, score = value) => ({ learnerId, score, value, unit: 'in-a-row' });
  const held = (b) => ['kid', 'sib'].map((id) => Number(b.rewards.gems[0].holders.includes(id)));

  it('has one holder, who changes when someone passes them, and pays only once the week is over', () => {
    expect(held(board(false, [row('kid', 17)]))).toEqual([1, 0]);
    expect(held(board(false, [row('kid', 17), row('sib', 17, 16.5)]))).toEqual([1, 0]); // a tie does not take it
    const passed = board(false, [row('sib', 18), row('kid', 17)]);
    expect(held(passed)).toEqual([0, 1]);
    expect(passed.rewards.personal.sib.gems).toEqual([]);
    expect(passed.rewards.gems[0]).toMatchObject({ unit: 'in-a-row', standings: [{ value: 18 }, { value: 17 }] });
    expect(board(true, [row('sib', 18), row('kid', 17)]).rewards.personal.sib.gems).toHaveLength(1);
  });
});

describe('activity-contest evidence carries what the score measures', () => {
  const rs = ruleset([{ id: 'race', kind: 'activity-contest', match: { activity: 'race' }, reward: { gems: 1 } }]);
  it('passes the readable value, its unit and the course through to the line', () => {
    const contests = { race: { closed: false, course: 'Sprint 1500', standings: [
      { learnerId: 'kid', score: 1e6 / 314, value: 314, unit: 'seconds' }, { learnerId: 'sib', score: 1e6 / 457, value: 457, unit: 'seconds' },
    ] } };
    expect(line(evaluate(rs, null, { contests }), 'race').evidence).toEqual([{ score: 1e6 / 314, best: 1e6 / 314, value: 314, unit: 'seconds', course: 'Sprint 1500' }]);
  });
  it('a provider that sends no value keeps the bare score', () => {
    const contests = { race: { closed: false, standings: [{ learnerId: 'kid', score: 12 }] } };
    expect(line(evaluate(rs, null, { contests }), 'race').evidence).toEqual([{ score: 12, best: 12 }]);
  });
});

describe('activity-variety', () => {
  const rs = ruleset([{ id: 'variety', kind: 'activity-variety', match: { activity: 'game-variety' }, count: 3, reward: { silver: 2, pearls: 1 }, ...award('variety') }], { awardsFrom: WEEK.from });
  const play = (...list) => ({ days: {}, milestones: {}, played: list.map(([game, day]) => ({ game, day })) });
  const three = [['chess', '2026-11-05'], ['race', '2026-11-03'], ['chess', '2026-11-04'], ['tetris', '2026-11-04']];

  it('earns once the count of different games is reached, each dated by its first day', () => {
    const seen = play(...three);
    seen.played.unshift(null, { game: 'hero' }); // unreadable entries never count
    const l = line(evaluate(rs, seen), 'variety');
    expect(l).toMatchObject({ status: 'earned', count: 1, amount: { silver: 2, gems: 0, pearls: 1 }, progress: { have: 3, need: 3 }, note: '3 of 3 games' });
    expect(l.evidence).toEqual([
      { game: 'race', day: '2026-11-03', state: 'done' }, { game: 'chess', day: '2026-11-04', state: 'done' }, { game: 'tetris', day: '2026-11-04', state: 'done' },
    ]);
    const more = line(evaluate(rs, play(...three, ['hero', '2026-11-05'])), 'variety');
    expect(more).toMatchObject({ count: 1, amount: { pearls: 1 }, progress: { have: 3, need: 3 } });
    expect(more.evidence).toHaveLength(4);
  });

  it('pending in the week, none once it is over short; a day outside the week does not count', () => {
    const facts = play(['chess', '2026-11-01'], ['hero', '2026-11-09'], ['race', '2026-11-03'], ['race', '2026-11-04']);
    expect(line(evaluate(rs, facts), 'variety')).toMatchObject({ status: 'pending', count: 0, amount: { pearls: 0 }, progress: { have: 1, need: 3 }, note: '1 of 3 games' });
    expect(line(evaluate(rs, facts, { today: '2026-11-09' }), 'variety')).toMatchObject({ status: 'none', progress: { have: 1, need: 3 } });
  });

  it('a day outside effective does not count', () => {
    const late = ruleset([{ id: 'variety', kind: 'activity-variety', match: { activity: 'game-variety' }, count: 3, reward: 1, effective: { from: '2026-11-04' } }]);
    expect(line(evaluate(late, play(...three)), 'variety').evidence.map((e) => e.game)).toEqual(['chess', 'tetris']);
  });

  it('a source that failed leaves it indeterminate with what is known, unless the known games already reach the count', () => {
    const partial = { ...play(['chess', '2026-11-04']), unavailable: ['game-variety'] };
    const l = line(evaluate(rs, partial, { today: '2026-11-09' }), 'variety');
    expect(l).toMatchObject({ status: 'indeterminate', amount: { pearls: 0 }, progress: { have: 1, need: 3 } });
    expect(l.evidence).toEqual([{ game: 'chess', day: '2026-11-04', state: 'done' }]);
    expect(line(evaluate(rs, { ...play(...three), unavailable: ['game-variety'] }), 'variety').status).toBe('earned');
    expect(line(evaluate(rs, null), 'variety')).toMatchObject({ status: 'indeterminate', evidence: [], progress: { have: 0, need: 3 } });
  });
});

describe('milestone pearls', () => {
  it('pays one pearl under a cap of one, and the evidence says the level when the source does', () => {
    const rs = ruleset([{ id: 'polish', kind: 'milestone', match: { activity: 'piano-polish-gem' }, cap: { count: 1 }, reward: { pearls: 1 }, ...award('polish') }], { awardsFrom: WEEK.from });
    const l = line(evaluate(rs, { days: {}, milestones: { 'piano-polish-gem': [{ key: 'a', day: '2026-11-02', level: 'gold' }, { key: 'b', day: '2026-11-03' }] } }), 'polish');
    expect(l).toMatchObject({ status: 'earned', amount: { silver: 0, gems: 0, pearls: 1 } });
    expect(l.evidence.map((e) => e.level)).toEqual(['gold', null]);
  });

  it('pays and shows the highest of several levels reached on one day, and the earlier of two days', () => {
    const rs = ruleset([{ id: 'whole', kind: 'milestone', match: { activity: 'piano-whole-piece' }, cap: { count: 1 }, reward: { pearls: 1 }, ...award('whole') }], { awardsFrom: WEEK.from });
    const at = (day, ...levels) => levels.map((level) => ({ key: `${level}:x`, day, level }));
    const paidFirst = (milestones) => line(evaluate(rs, { days: {}, milestones: { 'piano-whole-piece': milestones } }), 'whole').evidence.map((e) => e.level);
    expect(paidFirst(at('2026-11-03', 'bronze', 'diamond', 'gold', 'silver'))).toEqual(['diamond', 'gold', 'silver', 'bronze']);
    expect(paidFirst([...at('2026-11-04', 'gold'), ...at('2026-11-03', 'bronze')])).toEqual(['bronze', 'gold']);
  });
});

describe('an activity contest that is tied or decided', () => {
  const race = { id: 'race', kind: 'activity-contest', match: { activity: 'race' }, tie: { silver: 'all', gems: 'split' }, reward: { silver: 2, gems: 1 }, ...award('racing') };
  const rs = validateRuleset({ rules: [race], awardsFrom: WEEK.from });
  const tied = (closed = true) => ({ race: { closed, standings: [{ learnerId: 'kid-c', score: 1 }, { learnerId: 'kid-b', score: 9 }, { learnerId: 'kid-a', score: 9 }] } });
  const raceLine = (learnerId, extra) => line(evaluate(rs, null, { learnerId, contests: tied(), graceOver: { school: true }, ...extra }), 'race');
  const decided = { race: { winners: ['kid-a'] } };

  it('shares the gem and names the winners in standings order', () => {
    expect(raceLine('kid-a')).toMatchObject({ status: 'earned', amount: { silver: 2, gems: 0, pearls: 0 }, winners: ['kid-b', 'kid-a'], decided: false });
    expect(raceLine('kid-c')).toMatchObject({ status: 'none', winners: ['kid-b', 'kid-a'], decided: false });
    expect(raceLine('kid-a', { contests: { race: { closed: true, standings: [] } } })).toMatchObject({ status: 'none', winners: [] });
    expect(raceLine('kid-a', { contests: null })).toMatchObject({ status: 'indeterminate', winners: [], decided: false });
  });

  it('a closed contest pays the recorded winners, whatever the standings say now', () => {
    expect(raceLine('kid-a', { decided })).toMatchObject({ status: 'earned', leader: true, amount: { silver: 2, gems: 1 }, winners: ['kid-a'], decided: true, note: null });
    expect(raceLine('kid-b', { decided })).toMatchObject({ status: 'none', leader: false, amount: { silver: 0, gems: 0 }, winners: ['kid-a'], decided: true, evidence: [{ score: 9, best: 9 }] });
    expect(raceLine('kid-c', { decided: { race: { winners: ['kid-c', 'kid-a'] } } })).toMatchObject({ status: 'earned', amount: { gems: 0 }, evidence: [{ score: 1, best: 9 }] });
    expect(raceLine('kid-a', { decided: { race: { winners: [] } } })).toMatchObject({ status: 'none', winners: [], decided: true });
    expect(raceLine('kid-a', { decided: { other: { winners: ['kid-b'] } } })).toMatchObject({ amount: { gems: 0 }, decided: false });
  });

  it('closed, undecided and still in its grace period: pending for everyone, with a note; the ring grace is not this contest\'s', () => {
    for (const graceOver of [undefined, { rings: true }]) {
      expect(raceLine('kid-a', { graceOver })).toMatchObject({ status: 'pending', leader: true, note: 'Waiting for the last results' });
      expect(raceLine('kid-c', { graceOver })).toMatchObject({ status: 'pending', leader: false, note: 'Waiting for the last results' });
      expect(raceLine('kid-a', { graceOver, decided })).toMatchObject({ status: 'earned', decided: true });
    }
    expect(raceLine('kid-a', { graceOver: undefined, contests: tied(false) }).note).toBe('Leading');
  });

  it('the same contest on record under another rule id pays nobody again; one under no contest, or another, does not count', () => {
    const under = (contest) => ({ 'old-race': { winners: ['kid-a'], contest } });
    expect(raceLine('kid-a')).toMatchObject({ contest: 'activity-contest:race' });
    expect(raceLine('kid-a', { decided: under('activity-contest:race') })).toMatchObject({ status: 'indeterminate', amount: { silver: 0, gems: 0 }, decidedUnder: 'old-race' });
    expect(raceLine('kid-a', { decided: { ...under('activity-contest:race'), ...decided } })).toMatchObject({ status: 'earned', decided: true });
    for (const contest of [undefined, 'ring-contest']) expect(raceLine('kid-a', { decided: under(contest) }).status).toBe('earned');
  });

  it('an open contest ignores the record', () => {
    expect(raceLine('kid-b', { contests: tied(false), decided })).toMatchObject({ status: 'pending', leader: true, amount: { gems: 0 }, decided: false });
  });

  it('pays the record with no evidence once the contest must have closed', () => {
    const over = { decided, contestClosed: true, today: '2026-11-09' };
    expect(raceLine('kid-a', { ...over, contests: null })).toMatchObject({ status: 'earned', amount: { gems: 1 }, evidence: [], decided: true });
    expect(raceLine('kid-b', { ...over, contests: {} })).toMatchObject({ status: 'none', decided: true });
    // Saturday noon closes the ring contests only: a race runs to Sunday night.
    const saturday = { decided, contests: null, contestClosed: true, today: '2026-11-07' };
    expect(raceLine('kid-a', saturday)).toMatchObject({ status: 'indeterminate', decided: false });
    const improved = validateRuleset({ rules: [{ ...race, match: { activity: 'ring-improved' } }], awardsFrom: WEEK.from });
    const improvedLine = (extra) => line(evaluate(improved, null, { learnerId: 'kid-a', ...saturday, ...extra }), 'race');
    expect(improvedLine()).toMatchObject({ status: 'earned', amount: { gems: 1 }, decided: true });
    expect(improvedLine({ contestClosed: false })).toMatchObject({ status: 'indeterminate', decided: false });
  });
});

describe('weekly result review', () => {
  const rule = { id: 'reflex-streak', kind: 'activity-contest', match: { activity: 'reflex-streak' },
    requiresApproval: true, tie: { gems: 'split', silver: 'all' }, reward: { gems: 1, silver: 2 }, ...award('reflex') };
  const rs = ruleset([rule], { awardsFrom: WEEK.from });
  const score = (learnerId, reviews = {}, best = 14, closed = false) => evaluate(rs, null, {
    learnerId, reviews, reviewsClosed: closed, graceOver: { school: closed }, contests: { 'reflex-streak': { closed, settled: true,
      standings: [{ learnerId: 'kid', score: best, unit: 'hits' }, { learnerId: 'sib', score: 9 }] } },
  }).lines[0];
  it('removes waiting and declined scores before ranking, including Silver and late settlement', () => {
    const mine = score('kid');
    expect(mine.review).toMatchObject({ state: 'pending', unit: 'hits' });
    expect(mine.contestResult.contenders).toEqual([]);
    const reviews = { [score('sib').review.key]: { state: 'approved' } };
    expect(score('sib', reviews).leader).toBe(true);
    expect(score('kid', reviews, 14, true).amount.gems).toBe(0);
    expect(score('sib', reviews, 14, true).amount).toMatchObject({ gems: 1, silver: 2 });
    reviews[mine.review.key] = { state: 'declined' };
    expect(score('kid', reviews)).toMatchObject({ leader: false, status: 'pending' });
    reviews[mine.review.key] = { state: 'approved' };
    expect(score('kid', reviews).leader).toBe(true);
    expect(score('kid', reviews, 20).leader).toBe(false);
  });
  it('expires only the disputed result, and shares a verified tie', () => {
    const key = score('kid').review.key;
    const reviews = { [key]: { state: 'disputed', reviewer: 'sib' }, [score('sib').review.key]: { state: 'approved' } };
    expect(score('kid', reviews).review.state).toBe('disputed');
    expect(score('kid', reviews, 14, true).review.state).toBe('expired');
    expect(score('sib', reviews, 14, true).amount.gems).toBe(1);
    reviews[score('kid', {}, 9).review.key] = { state: 'approved' };
    expect(score('kid', reviews, 9, true)).toMatchObject({ sharedGem: true, winners: ['kid', 'sib'] });
  });
  it('excludes replacement scores only for participants in the same contest and week', () => {
    const key = score('kid', {}, 20).review.key;
    const deadlock = { state: 'disqualified', week: WEEK.from, ruleId: rule.id, participants: ['kid', 'sib'] };
    const read = decision => score('kid', { old: decision, [key]: { state: 'approved' } }, 20, true);
    expect(read(deadlock).review.state).toBe('disqualified');
    expect(read(deadlock).amount).toMatchObject({ silver: 0, gems: 0 });
    expect(read({ ...deadlock, week: '2026-10-26' }).amount.gems).toBe(1);
    expect(read({ ...deadlock, ruleId: 'other' }).amount.gems).toBe(1);
  });
  it('keeps a recorded winner when live evidence changes', () => {
    const [winner] = evaluate(rs, null, {
      reviewsClosed: true, decided: { [rule.id]: { winners: ['kid'] } },
      contests: { 'reflex-streak': { closed: true, settled: true, standings: [{ learnerId: 'kid', score: 99 }] } },
    }).lines;
    expect(winner.amount.gems).toBe(1);
  });
  it('waits before paying a personal goal', () => {
    const goal = ruleset([{ id: 'whole', kind: 'milestone', match: { activity: 'piano-whole-piece' },
      requiresApproval: true, cap: { count: 1 }, reward: { pearls: 1 }, ...award('whole') }], { awardsFrom: WEEK.from });
    const get = (reviews, reviewsClosed = false) => evaluate(goal, { days: {}, milestones: { 'piano-whole-piece': [{ day: WEEK.from, key: 'song', level: 'bronze' }] } }, { reviews, reviewsClosed }).lines[0];
    const held = get({});
    expect(held.amount.pearls).toBe(0);
    const dispute = { [held.review.key]: { state: 'disputed' } };
    expect(get(dispute).status).toBe('pending');
    expect(get(dispute, true).review.state).toBe('expired');
    expect(get(dispute, true).amount.pearls).toBe(0);
    expect(get({ [held.review.key]: { state: 'approved' } }).amount.pearls).toBe(1);
  });
});
