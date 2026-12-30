import { describe, expect, it, vi } from 'vitest';
import {
  FITNESS_GAMES, createFitnessAchievementProvider, findPersonalBests, isoWeekParam, ladderScore,
} from './fitnessAchievementProvider.mjs';

const H = 3_600_000;
// Study day with a 4am boundary in UTC (the test household lives in UTC).
const studyDay = (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10);
const week = { from: '2026-11-02', to: '2026-11-08' };
const MON4 = Date.parse('2026-11-02T04:00:00Z');
const ringMs = { fromMs: MON4, toMs: Date.parse('2026-11-07T12:00:00Z') };

const entry = (id, course, parts, over = {}) => ({
  id, date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`, course_id: course,
  win_condition: 'distance', goal_m: 1500, time_cap_s: null,
  participants: Object.entries(parts).map(([userId, t]) => ({ userId, isGhost: userId.startsWith('ghost:'), final_time_s: t, final_distance_m: 1500 })),
  ...over,
});

/** A Skyline run log, and a Reflex Ball period, with these runs and nothing unseen. */
const log = (...runs) => ({ readAll: vi.fn(async () => ({ runs, unread: [], unreadable: [] })) });
const period = (...runs) => ({ readPeriod: vi.fn(async () => ({ runs, unread: [] })) });

function deps(over = {}) {
  return {
    races: {
      getLadder: async () => ({ course: { id: 'sprint', win_condition: 'distance' }, standings: [
        { userId: 'kidA', bestValue: 100 }, { userId: 'ghost:kidA', bestValue: 50 }, { userId: 'kidB', bestValue: 125 }, { userId: 'dad', bestValue: 90 }] }),
      listIndexEntries: async () => [],
      listUnread: async () => ({ unread: [], unreadable: [], fresh: false }),
      get: async () => null,
    },
    cycleGameConfig: () => ({ featured_courses: [{ id: 'sprint', label: 'Sprint 1500' }] }),
    gliderRuns: log(),
    invadersRuns: log(),
    gliderActs: { list: () => [] },
    fitnessRings: { standings: async ({ learnerIds }) => learnerIds.map((learnerId) => ({ learnerId, rings: 0 })) },
    reflexBallRuns: period(),
    sessions: { listSessionsInRange: async () => [] },
    now: () => Date.parse('2026-11-10T00:00:00Z'),
    ...over,
  };
}

const args = (over = {}) => ({ learnerIds: ['kidA', 'kidB'], week, ringMs, schoolMs: { fromMs: MON4, toMs: MON4 + 7 * 24 * H }, contestClosed: false, today: '2026-11-04', studyDay, ...over });

describe('helpers', () => {
  it('turns a Monday into its ISO week and scores ladder values higher-better', () => {
    expect(isoWeekParam('2026-11-02')).toBe('2026-W45');
    expect(isoWeekParam('2026-12-28')).toBe('2026-W53');
    expect(ladderScore({ win_condition: 'distance' }, 100)).toBe(10000);
    expect(ladderScore({ win_condition: 'time' }, 2400)).toBe(2400);
    expect(ladderScore({ win_condition: 'time' }, 0)).toBeNull();
  });

  it('finds strict personal bests, never the first race, never lobby or ghost', () => {
    const pbs = findPersonalBests([
      entry('20261101100000', 'sprint', { kidA: 120, 'ghost:kidA': 10 }),
      entry('20261103100000', 'sprint', { kidA: 110, kidB: 200 }),
      entry('20261104100000', 'sprint', { kidA: 110 }),
      entry('20261105100000', null, { kidA: 50 }),
      entry('20261105110000', 'sprint', { kidA: null }),
    ], ['kidA', 'kidB']);
    expect(pbs).toEqual([{ learnerId: 'kidA', courseId: 'sprint', raceId: '20261103100000', date: '2026-11-03' }]);
  });

  it('an incomplete (ended-early) race is never a personal best and never sets the bar', () => {
    const pbs = findPersonalBests([
      entry('20261101100000', 'sprint', { kidA: 120 }),
      entry('20261102100000', 'sprint', { kidA: 60 }, { incomplete: true }),
      entry('20261103100000', 'sprint', { kidA: 110 }),
    ], ['kidA']);
    expect(pbs.map((p) => p.raceId)).toEqual(['20261103100000']);
    // an incomplete first ride does not become the bar a later ride must beat
    const first = findPersonalBests([
      entry('20261101100000', 'sprint', { kidA: 60 }, { incomplete: true }),
      entry('20261102100000', 'sprint', { kidA: 120 }),
      entry('20261103100000', 'sprint', { kidA: 110 }),
    ], ['kidA']);
    expect(first.map((p) => p.raceId)).toEqual(['20261103100000']);
  });

  it('keeps courses with the same id but a different goal apart', () => {
    const pbs = findPersonalBests([
      entry('20261101100000', 'sprint', { kidA: 120 }),
      entry('20261103100000', 'sprint', { kidA: 300 }, { goal_m: 3000 }),
      entry('20261104100000', 'sprint', { kidA: 250 }, { goal_m: 3000 }),
    ], ['kidA']);
    expect(pbs.map((p) => p.raceId)).toEqual(['20261104100000']);
  });
});

describe('createFitnessAchievementProvider', () => {
  it('declares its activities and requires its deps', () => {
    const p = createFitnessAchievementProvider(deps());
    expect(p.name).toBe('fitness');
    expect(p.activities).toEqual(['race', 'race-pb', 'glider-act', 'glider-bells', 'ring-improved', 'reflex-streak', 'glider-score', 'invaders-score', 'rings-lifetime', 'game-variety']);
    expect(() => createFitnessAchievementProvider({ ...deps(), sessions: {} })).toThrow(/sessions/);
  });

  it('race: roster-only ladder standings, scored higher-better, open until the week is over', async () => {
    let asked;
    const d = deps();
    const getLadder = d.races.getLadder;
    d.races.getLadder = async (q) => { asked = q; return getLadder(q); };
    const p = createFitnessAchievementProvider(d);
    const out = await p.week(args());
    expect(asked.week).toBe('2026-W45');
    // The score ranks; `value`/`unit` and the course are what a child reads (a distance course: seconds).
    expect(out.contests.race).toEqual({
      standings: [{ learnerId: 'kidA', score: 10000, value: 100, unit: 'seconds' }, { learnerId: 'kidB', score: 8000, value: 125, unit: 'seconds' }],
      course: 'Sprint 1500', closed: false, settled: true,
    });
    expect((await p.week(args({ today: '2026-11-09' }))).contests.race.closed).toBe(true);
  });

  it('race-pb: dated by the race epoch study day, labelled with the course', async () => {
    const d = deps();
    d.races.listIndexEntries = async () => [
      entry('20261025100000', 'sprint', { kidA: 120 }),
      entry('20261102010000', 'sprint', { kidA: 115 }), // local 01:00 Mon, but its UTC epoch is Sunday's study day
      entry('20261104100000', 'sprint', { kidA: 110 }),
    ];
    d.races.get = async (id) => ({ race: { id, date: id === '20261102010000' ? '2026-11-02T01:00:00Z' : '2026-11-04T10:00:00Z' } });
    const out = await createFitnessAchievementProvider(d).week(args());
    expect(out.learners.kidA.milestones['race-pb']).toEqual([{ key: 'sprint:20261104100000', day: '2026-11-04', label: 'New best on Sprint 1500' }]);
    expect(out.learners.kidB.milestones['race-pb']).toEqual([]);
  });

  it('glider: first completion from the run log; every bell judged against the act bell set', async () => {
    const run = (id, rider, course, endedAt, status, collectibles) => ({ run: { id, course_id: course, status, ended_at: endedAt }, rider: { user_id: rider }, collectibles });
    const d = deps({
      gliderActs: { list: () => [{ id: 'mountain-pass', name: 'Mountain Pass', segments: [
        { type: 'open' }, { type: 'collectible-path', collectibles: [{ id: 'b1' }, { id: 'b2' }] }] }] },
      gliderRuns: log(
        run('r3', 'kidA', 'mountain-pass', '2026-11-03T18:00:00Z', 'completed', ['b1', 'b2']),
        run('r1', 'kidA', 'mountain-pass', '2026-10-20T18:00:00Z', 'completed', ['b1']),
        run('r4', 'kidB', 'mountain-pass', '2026-11-04T18:00:00Z', 'abandoned', ['b1', 'b2']),
        run('r5', 'kidB', 'mountain-pass', '2026-11-05T18:00:00Z', 'completed', ['b1']),
        run('r6', 'ghost:x', 'mountain-pass', '2026-11-05T18:00:00Z', 'completed', ['b1', 'b2']),
      ),
    });
    const out = await createFitnessAchievementProvider(d).week(args());
    // KidA finished the act weeks ago — no act milestone this week; his first all-bell run is this week.
    expect(out.learners.kidA.milestones['glider-act']).toEqual([]);
    expect(out.learners.kidA.milestones['glider-bells']).toEqual([{ key: expect.stringMatching(/^mountain-pass:/), day: '2026-11-03', label: 'Every bell in Mountain Pass' }]);
    expect(out.learners.kidB.milestones['glider-act']).toEqual([{ key: 'mountain-pass', day: '2026-11-05', label: 'Finished Mountain Pass' }]);
    expect(out.learners.kidB.milestones['glider-bells'][0].day).toBe('2026-11-04');
    expect(out.learners.kidB.milestones['glider-bells'][0].key).toBe(out.learners.kidA.milestones['glider-bells'][0].key);
  });

  it('ring-improved: the percentage over each rider\'s own last week; no rings last week, no standing', async () => {
    const rings = { kidA: [1049, 829], kidB: [1347, 2051], kidC: [500, 0], kidD: [110, 100] };
    const asked = [];
    const d = deps({ fitnessRings: { standings: async ({ learnerIds, fromMs, toMs }) => {
      const back = Math.round((MON4 - fromMs) / (7 * 24 * H));
      asked.push([back, toMs - fromMs]);
      return learnerIds.map((learnerId) => ({ learnerId, rings: rings[learnerId][back] }));
    } } });
    const out = (await createFitnessAchievementProvider(d).week(args({ learnerIds: Object.keys(rings), contestClosed: true }))).contests['ring-improved'];
    expect(asked.map(([back]) => back)).toEqual([0, 1]);
    expect(asked[0][1]).toBe(asked[1][1]); // the whole of both award weeks
    expect(out).toMatchObject({ closed: true, settled: true });
    expect(out.standings.map(({ learnerId, value, unit }) => [learnerId, value, unit])).toEqual([
      ['kidA', 26.5, 'percent-vs-last-week'], ['kidB', -34.3, 'percent-vs-last-week'], ['kidD', 10, 'percent-vs-last-week']]);
    expect(out.standings.find((row) => row.learnerId === 'kidB').score).toBeLessThan(0); // never leads
  });

  it('ring-improved is not settled while anyone\'s workout this week can still grow; older weeks do not matter', async () => {
    const read = (moving) => createFitnessAchievementProvider(deps({ fitnessRings: { standings: async ({ learnerIds, fromMs }) => {
      const i = Math.round((MON4 - fromMs) / (7 * 24 * H));
      return learnerIds.map((learnerId) => ({ learnerId, rings: 10, settled: !(i === moving && learnerId === 'kidB') }));
    } } })).week(args({ contestClosed: true }));
    expect((await read(0)).contests['ring-improved'].settled).toBe(false);
    expect((await read(1)).contests['ring-improved'].settled).toBe(true);
  });

  it('race and reflex-streak are not settled while a race or run file cannot be read, for six hours after the week', async () => {
    const END = MON4 + 7 * 24 * H;
    const settled = async (now, races, runs) => {
      const d = deps({ now: () => now });
      const rows = [];
      const getLadder = d.races.getLadder;
      d.races.listIndexEntries = async () => rows;
      d.races.getLadder = async (q) => { expect(q.rows).toBe(rows); return getLadder(q); };
      // Asked about the same rows the ladder was made from.
      d.races.listUnread = async (q) => { expect(q).toMatchObject({ from: week.from, to: week.to }); expect(q.entries).toBe(rows); return { unread: races, unreadable: [], fresh: false }; };
      d.reflexBallRuns = { readPeriod: async (q) => { expect(q).toEqual({ fromMs: MON4, toMs: END }); return { runs: [], unread: runs }; } };
      const { contests } = await createFitnessAchievementProvider(d).week(args());
      return [contests.race.settled, contests['reflex-streak'].settled];
    };
    expect(await settled(END, [], [])).toEqual([true, true]);
    expect(await settled(END, ['x'], [])).toEqual([false, true]);
    expect(await settled(END, [], ['x'])).toEqual([true, false]);
    expect(await settled(END + 6 * H, ['x'], ['x'])).toEqual([true, true]);
  });

  it('nothing is settled while its log has only just started to be read, however long ago the week ended', async () => {
    const END = MON4 + 7 * 24 * H;
    const settled = async (at) => {
      const none = { unread: [], unreadable: [], fresh: true };
      const log = { readAll: async () => ({ runs: [], ...none }) };
      const d = deps({ now: () => at, gliderRuns: log, invadersRuns: log, reflexBallRuns: { readPeriod: async () => ({ runs: [], ...none }) } });
      d.races.listUnread = async () => none;
      const { contests } = await createFitnessAchievementProvider(d).week(args());
      return ['race', 'reflex-streak', 'glider-score', 'invaders-score'].map((activity) => contests[activity].settled);
    };
    expect(await settled(END + H)).toEqual([false, false, false, false]);
    expect(await settled(END + 6 * H)).toEqual([false, false, false, false]);
    expect(await settled(END + 60 * H)).toEqual([false, false, false, false]);
  });

  it('a race of any week that will not open hides personal bests for as long as it lasts, one of this week the games played for six hours', async () => {
    const END = MON4 + 7 * 24 * H;
    const read = async (at, unread) => {
      const d = deps({ now: () => at });
      d.races.listUnread = async () => ({ unread, unreadable: ['locked'], fresh: false });
      return (await createFitnessAchievementProvider(d).week(args())).unavailable.sort();
    };
    expect(await read(END, ['locked'])).toEqual(['game-variety', 'race-pb']);
    expect(await read(END, [])).toEqual(['race-pb']);
    expect(await read(END + 6 * H, ['locked'])).toEqual(['race-pb']);
    expect(await read(END + 600 * H, [])).toEqual(['race-pb']);
  });

  it('a listed race whose own file will not open dates no personal best; the games played go by its folder once the six hours are over', async () => {
    const read = async (at) => {
      const d = deps({ now: () => at });
      d.races.listIndexEntries = async () => [entry('20261020100000', 'sprint', { kidA: 100 }), entry('20261103010000', 'sprint', { kidA: 90 })];
      d.races.get = async () => { throw new Error('EACCES'); };
      return createFitnessAchievementProvider(d).week(args());
    };
    const early = await read(MON4 + 7 * 24 * H);
    expect(early.unavailable).toEqual([]);
    expect([...early.learners.kidA.unavailable].sort()).toEqual(['game-variety', 'race-pb']);
    expect(early.learners.kidA.milestones).not.toHaveProperty('race-pb');
    // kidB was not in that race.
    expect(early.learners.kidB).not.toHaveProperty('unavailable');
    expect(early.learners.kidB.milestones['race-pb']).toEqual([]);
    const late = await read(MON4 + (7 * 24 + 6) * H);
    expect(late.unavailable).toEqual([]);
    expect(late.learners.kidA.unavailable).toEqual(['race-pb']);
    expect(late.learners.kidA.played).toEqual([{ game: 'cycle-race', day: '2026-11-03' }]);
  });

  it('reflex-streak: the week\'s longest streak among the roster; of equal streaks only the first leads; open until the week is over', async () => {
    let asked;
    const d = deps({ reflexBallRuns: { readPeriod: async (window) => {
      asked = window;
      return { unread: [], runs: [{ user_id: 'dad', streak: 80 }, { user_id: 'kidB', streak: 17 }, { user_id: 'kidA', streak: 17 }, { user_id: 'kidB', streak: 12 }, { user_id: 'kidC', streak: 9 }] };
    } } });
    const p = createFitnessAchievementProvider(d);
    const out = await p.week(args({ learnerIds: ['kidA', 'kidB', 'kidC'] }));
    expect(asked).toEqual({ fromMs: MON4, toMs: MON4 + 7 * 24 * H });
    expect(out.contests['reflex-streak']).toEqual({ closed: false, settled: true, standings: [
      { learnerId: 'kidB', score: 17, value: 17, unit: 'in-a-row' },
      { learnerId: 'kidA', score: 16.5, value: 17, unit: 'in-a-row' },
      { learnerId: 'kidC', score: 9, value: 9, unit: 'in-a-row' },
    ] });
    expect((await p.week(args({ today: '2026-11-09' }))).contests['reflex-streak'].closed).toBe(true);
  });

  it('ringMarksCrossed: early marks, then every 10,000', async () => {
    const { ringMarksCrossed } = await import('./fitnessAchievementProvider.mjs');
    expect(ringMarksCrossed(900, 1200)).toEqual([1000]);
    expect(ringMarksCrossed(4000, 10500)).toEqual([5000, 10000]);
    expect(ringMarksCrossed(88_500, 91_200)).toEqual([90000]);
    expect(ringMarksCrossed(91_000, 91_500)).toEqual([]);
  });

  it('rings-lifetime: reports a mark crossed this week by a settled session, never a past one', async () => {
    const s = (id, start, rings, over = {}) => ({ sessionId: id, startTime: Date.parse(start), endTime: Date.parse(start) + H, finalized: true, participants: Object.fromEntries(Object.entries(rings).map(([k, n]) => [k, { rings: n }])), ...over });
    const d = deps({ sessions: { listSessionsInRange: async () => [
      s('c', '2026-11-03T18:00:00Z', { kidA: 30, kidB: 10 }),
      s('a', '2026-10-01T18:00:00Z', { kidA: 980, kidB: 4990 }),
      s('b', '2026-11-02T03:00:00Z', { kidA: 10 }), // before 4am Monday → Sunday's study day
      s('d', '2026-11-04T18:00:00Z', { kidB: 5 }, { finalized: false, endTime: Date.now() }),
    ] } });
    const out = await createFitnessAchievementProvider(d).week(args());
    expect(out.learners.kidA.milestones['rings-lifetime']).toEqual([{ key: '1000', day: '2026-11-03', label: '1,000 lifetime rings' }]);
    expect(out.learners.kidB.milestones['rings-lifetime']).toEqual([{ key: '5000', day: '2026-11-03', label: '5,000 lifetime rings' }]);
  });

  it('one failing source makes only its activities unavailable', async () => {
    const warns = [];
    const d = deps({
      gliderRuns: { readAll: async () => { throw new Error('disk gone'); } },
      logger: { warn: (e, data) => warns.push([e, data]), debug() {} },
    });
    const out = await createFitnessAchievementProvider(d).week(args());
    expect(out.unavailable.sort()).toEqual(['game-variety', 'glider-act', 'glider-bells', 'glider-score']);
    expect(out.learners.kidA.milestones['glider-act']).toBeUndefined();
    expect(out.learners.kidA.milestones['race-pb']).toEqual([]);
    expect(out.contests.race.standings.length).toBe(2);
    expect(warns[0][0]).toBe('fitness.achievements.source-failed');
  });
});

const glide = (id, rider, endedAt, score, status = 'completed') => ({
  run: { id, course_id: 'mountain-pass', status, ended_at: endedAt }, rider: { user_id: rider }, collectibles: [], result: { outcome: { score } },
});
const invade = (id, rider, endedAt, score, status = 'completed', run = {}) => ({
  run: { id, level_id: 'invaders-1-1', status, ended_at: endedAt, score, ...run }, rider: { user_id: rider },
});

describe('glider-score and invaders-score', () => {
  it('take each learner\'s best completed run of the school week; ties stay tied', async () => {
    const p = createFitnessAchievementProvider(deps({
      gliderRuns: log(
        glide('g1', 'kidA', '2026-11-03T18:00:00Z', 12), glide('g2', 'kidA', '2026-11-04T18:00:00Z', 20), glide('g3', 'kidA', '2026-11-05T18:00:00Z', 9),
        glide('g4', 'kidB', '2026-11-05T18:00:00Z', 20), glide('g5', 'dad', '2026-11-05T18:00:00Z', 99),
        glide('g6', 'kidB', '2026-11-05T19:00:00Z', 50, 'abandoned'),
      ),
      invadersRuns: log(
        invade('i1', 'kidA', '2026-11-03T18:00:00Z', 300), invade('i2', 'kidA', '2026-11-03T19:00:00Z', 900, 'failed'),
        invade('i3', 'kidB', '2026-11-03T18:00:00Z', 800, 'abandoned'), invade('i4', 'dad', '2026-11-03T18:00:00Z', 700, 'completed', { partner_id: 'kidB' }),
      ),
    }));
    const { contests } = await p.week(args());
    expect(contests['glider-score']).toEqual({ closed: false, settled: true, standings: [
      { learnerId: 'kidA', score: 20, value: 20, unit: 'points' }, { learnerId: 'kidB', score: 20, value: 20, unit: 'points' }] });
    expect(contests['invaders-score']).toEqual({ closed: false, settled: true, standings: [{ learnerId: 'kidA', score: 300, value: 300, unit: 'points' }] });
    const over = (await p.week(args({ today: '2026-11-09' }))).contests;
    expect([over['glider-score'].closed, over['invaders-score'].closed]).toEqual([true, true]);
  });

  it('count a run by the study day it ended on, and only a positive finite score', async () => {
    const { contests } = await createFitnessAchievementProvider(deps({ gliderRuns: log(
      glide('g1', 'kidA', '2026-11-02T03:59:59Z', 90), // Sunday's study day
      glide('g2', 'kidA', '2026-11-02T04:00:00Z', 5),
      glide('g3', 'kidA', '2026-11-09T04:00:00Z', 80), // next Monday
      glide('g4', 'kidB', '2026-11-09T03:59:59Z', 7),
      glide('g5', 'kidB', '2026-11-04T18:00:00Z', undefined), glide('g6', 'kidB', 'garbage', 70),
    ), invadersRuns: log(invade('i1', 'kidA', '2026-11-04T18:00:00Z', 0)) })).week(args());
    expect(contests['glider-score'].standings.map((s) => [s.learnerId, s.score])).toEqual([['kidA', 5], ['kidB', 7]]);
    expect(contests['invaders-score'].standings).toEqual([]);
  });

  it('are not settled while a run file of the week cannot be read, for six hours after it', async () => {
    const END = MON4 + 7 * 24 * H;
    const read = async (at) => {
      const torn = { readAll: async (range) => { expect(range).toEqual({ from: '2026-11-01', to: '2026-11-09' }); return { runs: [], unread: ['x'], unreadable: [] }; } };
      const { contests } = await createFitnessAchievementProvider(deps({ now: () => at, invadersRuns: torn })).week(args());
      return [contests['glider-score'].settled, contests['invaders-score'].settled];
    };
    expect(await read(END)).toEqual([true, false]);
    expect(await read(END + 6 * H)).toEqual([true, true]);
  });

  it('a run that will not open: an old one leaves the scores alone but dates no first completion; one of this week also hides the games played', async () => {
    const read = (unread, afterMs = 0) => createFitnessAchievementProvider(deps({
      now: () => MON4 + 7 * 24 * H + afterMs,
      gliderRuns: { readAll: async () => ({ runs: [glide('g1', 'kidA', '2026-11-03T18:00:00Z', 5)], unread, unreadable: ['locked'] }) },
    })).week(args());
    const old = await read([]);
    expect(old.unavailable.sort()).toEqual(['glider-act', 'glider-bells']);
    expect(old.contests['glider-score']).toMatchObject({ settled: true, standings: [{ learnerId: 'kidA', score: 5 }] });
    const now = await read(['locked']);
    expect(now.unavailable.sort()).toEqual(['game-variety', 'glider-act', 'glider-bells']);
    expect(now.contests['glider-score'].settled).toBe(false);
    // Its week does not wait for it for ever; a first completion does.
    expect((await read(['locked'], 6 * H)).unavailable.sort()).toEqual(['glider-act', 'glider-bells']);
  });
});

describe('games played', () => {
  const race = (id, parts, over = {}) => ({ ...entry(id, null, parts, over) });

  it('names every game played to a result, win or lose, once a day', async () => {
    const d = deps({
      gliderRuns: log(glide('g1', 'kidA', '2026-11-03T18:00:00Z', 0), glide('g2', 'kidA', '2026-11-03T19:00:00Z', 5), glide('g3', 'kidB', '2026-11-03T19:00:00Z', 5, 'abandoned')),
      invadersRuns: log(invade('i1', 'kidA', '2026-11-04T18:00:00Z', 10, 'failed'), invade('i2', 'kidB', '2026-11-04T18:00:00Z', 10, 'abandoned')),
      reflexBallRuns: period({ user_id: 'kidA', streak: 9, started_at: '2026-11-06T18:00:00Z' }, { user_id: 'kidA', streak: 4, started_at: '2026-11-05T02:00:00Z' }),
    });
    d.races.listIndexEntries = async () => [
      race('20261105100000', { kidA: 300, 'ghost:kidB': 100 }),
      race('20261106100000', { kidB: 300 }, { incomplete: true }), // ended early
      race('20261102010000', { kidB: 300 }), // 1 am Monday: Sunday's study day
      race('20261107010000', { kidB: 300 }), // 1 am Saturday: Friday's
      race('20261020100000', { kidB: 300 }),
    ];
    d.races.get = vi.fn(async (id) => ({ race: { id, date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T01:00:00Z` } }));
    const out = await createFitnessAchievementProvider(d).week(args());
    const byGame = (id) => [...out.learners[id].played].sort((a, b) => `${a.game}${a.day}`.localeCompare(`${b.game}${b.day}`));
    expect(byGame('kidA')).toEqual([
      { game: 'cycle-race', day: '2026-11-05' }, { game: 'reflex-ball', day: '2026-11-04' }, { game: 'reflex-ball', day: '2026-11-06' },
      { game: 'skyline-glider', day: '2026-11-03' }, { game: 'skyline-invaders', day: '2026-11-04' },
    ]);
    expect(byGame('kidB')).toEqual([{ game: 'cycle-race', day: '2026-11-06' }]);
    // Only a race in the small hours needs its own file for the study day.
    expect(d.races.get.mock.calls.map((c) => c[0]).sort()).toEqual(['20261102010000', '20261107010000']);
    expect(FITNESS_GAMES).toEqual(['cycle-race', 'skyline-glider', 'skyline-invaders', 'reflex-ball']);
    expect(out.unavailable).toEqual([]);
  });

  it('a race whose day cannot be told is unknown for its riders alone, and hides none of their other games', async () => {
    const d = deps({ gliderRuns: log(glide('g1', 'kidA', '2026-11-03T18:00:00Z', 5), glide('g2', 'kidB', '2026-11-03T18:00:00Z', 5)) });
    d.now = () => MON4 + 48 * H;
    d.races.listIndexEntries = async () => [race('20261104010000', { kidA: 300 }), race('20261105100000', { kidA: 300, kidB: 300 })];
    d.races.get = async () => { throw new Error('EIO'); };
    const out = await createFitnessAchievementProvider(d).week(args());
    expect(out.unavailable).toEqual([]);
    expect(out.learners.kidA.unavailable).toEqual(['game-variety']);
    expect(out.learners.kidB).not.toHaveProperty('unavailable');
    const games = (id) => out.learners[id].played.map((p) => `${p.game} ${p.day}`).sort();
    expect(games('kidA')).toEqual(['cycle-race 2026-11-05', 'skyline-glider 2026-11-03']);
    expect(games('kidB')).toEqual(['cycle-race 2026-11-05', 'skyline-glider 2026-11-03']);
    expect(out.contests.race).toBeDefined();
  });

  it('a rider parked before finishing did not play the race to a result', async () => {
    const d = deps();
    const r = race('20261105100000', { kidA: null, kidB: 200 });
    r.participants[0].stopped = true;
    r.participants[1].stopped = true; // stopped pedalling after the line
    d.races.listIndexEntries = async () => [r];
    const out = await createFitnessAchievementProvider(d).week(args());
    expect([out.learners.kidA.played, out.learners.kidB.played]).toEqual([[], [{ game: 'cycle-race', day: '2026-11-05' }]]);
  });

  it('a failing game leaves the others readable and marks itself and game-variety unavailable', async () => {
    const out = await createFitnessAchievementProvider(deps({
      gliderRuns: log(glide('g1', 'kidA', '2026-11-03T18:00:00Z', 5)),
      invadersRuns: { readAll: async () => { throw new Error('EACCES'); } },
    })).week(args());
    expect(out.unavailable.sort()).toEqual(['game-variety', 'invaders-score']);
    expect(out.contests['invaders-score']).toBeUndefined();
    expect(out.contests['glider-score'].standings).toHaveLength(1);
    expect(out.learners.kidA.played).toEqual([{ game: 'skyline-glider', day: '2026-11-03' }]);
  });

  it('reads each run log once', async () => {
    const d = deps();
    d.races.listIndexEntries = vi.fn(async () => []);
    await createFitnessAchievementProvider(d).week(args());
    for (const read of [d.gliderRuns.readAll, d.invadersRuns.readAll, d.reflexBallRuns.readPeriod, d.races.listIndexEntries]) expect(read).toHaveBeenCalledTimes(1);
  });
});
