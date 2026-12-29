// @vitest-environment node
// Gems and pearls paid end to end: the real preview, payout, ledger and
// contest-results store over a temp household.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { YamlEconomyDatastore } from "../adapters/persistence/YamlEconomyDatastore.mjs";
import { YamlContestResultsStore } from "../adapters/persistence/YamlContestResultsStore.mjs";
import { EconomyConfigProjection } from '../adapters/config/EconomyConfigProjection.mjs';
import { EconomyService } from "./EconomyService.mjs";
import { PayoutService, payoutMeta } from "./PayoutService.mjs";
import { EarningsPreviewService } from "./EarningsPreviewService.mjs";
import { validateRuleset } from "../domain/earnings/index.mjs";
import { CompositeAchievementEvidence } from "./CompositeAchievementEvidence.mjs";
import { certificationGoal } from '../../portable/schoolRewards.mjs';
import { createPianoAchievementProvider } from '../../../../learning/piano/server/application/PianoAchievementProvider.mjs';
import { createSchoolAchievementProvider } from "../../../../learning/school/server/application/SchoolAchievementProvider.mjs";
import { CardLadderSittingService } from "../../../../learning/school/server/application/CardLadderSittingService.mjs";
import { YamlCardLadderStore } from "../../../../learning/school/server/adapters/cardLadder/YamlCardLadderStore.mjs";
import { createFitnessRingsProvider } from "../../../../wellness/fitness/server/application/measures/fitnessRingsProvider.mjs";
import { YamlSessionDatastore } from "../../../../wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs";
import { studyDayForInstant } from "../../../../learning/school/server/domain-study-day.mjs";

const KIDS = ['kid-a', 'kid-b', 'kid-c'];
const WEEK = '2027-01-04';
const TZ = 'America/Los_Angeles';
const NOON = '2027-01-09T20:00:00.000Z'; // Saturday 12:00 local: the ring contest closes
const award = (id, over) => ({ id, effective: { from: '2026-12-28' }, award: { category: id }, ...over });
const RULES = {
  awardsFrom: '2026-12-28',
  rules: [
    { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
    award('pearl-green', { kind: 'week-met', reward: { pearls: 1 } }),
    award('gem-rings', { kind: 'ring-contest', tie: { silver: 'all', gems: 'split' }, reward: { gems: 1 } }),
  ],
};
const OLD_RULES = { rules: [
  RULES.rules[0], { id: 'green-week', kind: 'week-met', reward: { silver: 5, gems: 1 } },
  { id: 'contest', kind: 'ring-contest', tie: 'all', reward: { silver: 5, gems: 1 } },
] };

function recorder() {
  const entries = [];
  const log = (level) => (event, data) => entries.push({ level, event, data });
  return { logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') }, of: (event) => entries.filter((e) => e.event === event) };
}

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'economy-contests-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function setup({ rules = RULES, rings = {}, mode = 'live', results, ringEvidence = null, achievements = null, learnerFacts = null, providers = null, now = '2027-01-10T18:00:00.000Z' } = {}) {
  const state = { rings, now, mode, contests: achievements };
  const log = recorder();
  const configService = {
    getUserProfile: (id) => (KIDS.includes(id) ? { id } : null),
    getUserDir: (id) => path.join(root, 'users', id),
    getHouseholdAppConfig: () => ({}),
    getHouseholdPath: (rel) => path.join(root, rel),
  };
  const datastore = new YamlEconomyDatastore({ configService });
  const economy = new EconomyService({ datastore, configProjection: new EconomyConfigProjection({ configService, logger: log.logger }), clock: () => new Date(state.now), logger: log.logger });
  const store = results === undefined ? new YamlContestResultsStore({ configService, clock: () => new Date(state.now), logger: log.logger }) : results;
  const preview = new EarningsPreviewService({
    rules: { get: async () => validateRuleset(rules) },
    schoolEvidence: { async schoolWeek({ week }) {
      const day = (i) => new Date(Date.parse(`${week.from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      return {
        sectionDays: [{ day: day(0), subject: 'language', state: 'served', reason: null }],
        days: [0, 1, 2, 3, 4].map((i) => ({ day: day(i), state: 'met', reason: null })),
        week: { weekId: week.from, state: 'met', reason: null, open: false }, units: [],
      };
    } },
    ringEvidence: ringEvidence?.(state) ?? { standings: async ({ learnerIds }) => learnerIds.map((learnerId) => ({ learnerId, rings: state.rings[learnerId] ?? 0, sessions: [], settled: true })) },
    achievementEvidence: providers ? new CompositeAchievementEvidence({ providers, logger: log.logger }) : achievements || learnerFacts ? { week: async () => ({ learners: learnerFacts?.() ?? {}, contests: state.contests, unavailable: [] }) } : null,
    contestResults: store,
    learners: async () => KIDS.map((id) => ({ id })),
    clock: () => new Date(state.now),
    timezone: TZ,
    logger: log.logger,
  });
  const payout = new PayoutService({ preview, economy, contestResults: store, config: { catalog: () => ({ mode: state.mode }) }, logger: log.logger });
  const file = path.join(root, 'economy', 'contest-results', `${WEEK}.yml`);
  return {
    state, log, payout, preview, economy, store, file,
    ledger: (id) => datastore.readAllTransactions(id),
    settle: (learnerId, over = {}) => payout.settle({ learnerId, week: WEEK, ...over }),
    held: async (id) => (({ silver, gems, pearls }) => ({ silver, gems, pearls }))((await economy.getBalance(id)).balances),
    record: async () => (await store.week(WEEK))['gem-rings']?.winners ?? null,
  };
}
const lineOf = (week, ruleId) => week.lines.find((l) => l.ruleId === ruleId);

describe('gems and pearls pay once', () => {
  it('two tied learners share one recorded gem, in either order of settling, from one record; settling again pays nothing', async () => {
    for (const order of [['kid-a', 'kid-b'], ['kid-b', 'kid-a']]) {
      const t = setup({ rings: { 'kid-a': 300, 'kid-b': 300, 'kid-c': 10 } });
      for (const id of order) await t.settle(id);
      expect(await t.record()).toEqual(['kid-a', 'kid-b']);
      expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
      expect(await t.held('kid-b')).toEqual({ silver: 2, gems: 0, pearls: 1 });
      const before = t.ledger('kid-a').length;
      expect((await t.settle('kid-a')).minted).toEqual([]);
      await t.payout.settleAll({ week: WEEK });
      expect(t.ledger('kid-a')).toHaveLength(before);
      expect(await t.held('kid-c')).toEqual({ silver: 2, gems: 0, pearls: 1 });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('a pearl that cannot be checked for one learner is held for them, and paid to the other', async () => {
    const rules = { ...RULES, rules: [...RULES.rules, award('pearl-piece', { kind: 'milestone', match: { activity: 'piano-whole-piece' }, cap: { count: 1 }, reward: { pearls: 1 } })] };
    const done = { days: {}, milestones: { 'piano-whole-piece': [{ key: 'bronze:x', day: WEEK, label: 'x', level: 'bronze' }] } };
    let ofA = { days: {}, milestones: {}, unavailable: ['piano-whole-piece'] };
    const t = setup({ rules, learnerFacts: () => ({ 'kid-a': ofA, 'kid-b': done }) });
    await t.payout.settleAll({ week: WEEK });
    expect(lineOf(await t.preview.preview({ learnerId: 'kid-a', week: WEEK }), 'pearl-piece').status).toBe('indeterminate');
    expect((await t.held('kid-a')).pearls).toBe(1); // the green week alone
    expect((await t.held('kid-b')).pearls).toBe(2);
    ofA = done;
    t.preview.invalidateAchievements();
    await t.payout.settleAll({ week: WEEK });
    expect((await t.held('kid-a')).pearls).toBe(2);
    expect((await t.held('kid-b')).pearls).toBe(2);
  });

  it.each([
    ['a finished book', 'book-finished'], ['New Words', 'cards-mastered'], ['a perfect sheet', 'perfect-sheet'], ['flashcards', 'card-goal'],
  ])('%s: a read that fails holds its learner\'s pearl alone, until it works', async (_name, activity) => {
    const DAY = '2027-01-06';
    const broken = new Set(['kid-a']);
    // Every child did it; reading kid-a's fails. (The stores skip a damaged sheet file; they do not fail for it.)
    const own = (id, got) => { if (broken.has(id)) throw new Error('EIO'); return got; };
    const school = createSchoolAchievementProvider({
      bookLog: { listForLearner: async (id) => own(id, [{ id: 'r', status: 'finished', finishedOn: DAY, book: { isbn: '111' }, entries: [] }]) },
      cardLadder: { achievementRecord: async ({ userId }) => own(userId, { packages: [{ package: 'p', doneDays: [DAY], signOffs: Array.from({ length: 10 }, (_, i) => ({ wordId: `w${i}`, day: DAY })) }] }) },
      sessions: { execute: async ({ learnerId }) => own(learnerId, [{ sessionId: 's', unitId: 'math-1', gradedAt: `${DAY}T20:00:00Z`, gradedCorrectCount: 3, gradedTotalCount: 3 }]) },
      readingLog: { listForDay: async () => [] },
      logger: { warn() {} },
    });
    const rule = activity === 'card-goal' ? { kind: 'activity-days', days: 1 } : { kind: 'milestone', cap: { count: 1 } };
    const t = setup({ rules: { ...RULES, rules: [award('pearl-school', { ...rule, match: { activity }, reward: { pearls: 1 } })] }, providers: [school] });
    const status = async (learnerId) => lineOf(await t.preview.preview({ learnerId, week: WEEK }), 'pearl-school').status;
    const pearls = () => Promise.all(['kid-a', 'kid-b'].map(async (id) => (await t.held(id)).pearls));
    await t.payout.settleAll({ week: WEEK });
    expect([await status('kid-a'), await status('kid-b')]).toEqual(['indeterminate', 'earned']);
    expect(await pearls()).toEqual([0, 1]);
    broken.clear();
    t.preview.invalidateAchievements();
    await t.payout.settleAll({ week: WEEK });
    await t.payout.settleAll({ week: WEEK });
    expect(await status('kid-a')).toBe('earned');
    expect(await pearls()).toEqual([1, 1]);
  });

  it.each([['status', 'cards-mastered', { kind: 'milestone', cap: { count: 1 } }], ['day', 'card-goal', { kind: 'activity-days', days: 1 }]])('flashcards: an emptied %s file holds its owner\'s pearl, so words from October are not paid again', async (kind, activity, rule) => {
    const DAY = '2027-01-06';
    const configService = { getUserProfile: (id) => (KIDS.includes(id) ? { id } : null), getUserDir: (id) => path.join(root, 'users', id) };
    const folder = (id, pkg) => path.join(root, 'users', id, 'apps/school/card-ladder', pkg);
    const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); };
    /** `days`: when each word was signed off. */
    const cards = (id, pkg, days) => {
      put(path.join(folder(id, pkg), 'status.yml'), { schema: 'school.card-ladder-status/v3', words: Object.fromEntries(days.map((day, i) => [`w${i}`, { state: 'mastered', typedSignedOff: day }])) });
      put(path.join(folder(id, pkg), 'days', `${DAY}.yml`), { schema: 'school.card-ladder-day/v1', day: DAY, doneAt: `${DAY}T20:00:00.000Z` });
    };
    const october = (count) => Array(count).fill('2026-10-06');
    cards('kid-a', 'deck-1', october(5)); // with deck-2 the tenth word was in October
    cards('kid-a', 'deck-2', [...october(9), DAY]);
    cards('kid-b', 'deck-1', Array(10).fill(DAY));
    fs.mkdirSync(folder('kid-b', 'deck-2'), { recursive: true }); // opened, and nothing saved in it: no reason to hold

    const nothing = () => null;
    const store = new YamlCardLadderStore({ configService, logger: { info() {}, warn() {}, error() {} } });
    const cardLadder = new CardLadderSittingService({
      stores: { open: nothing, forToken: nothing, peek: () => store.readOnlyView() }, decks: { getFlashcardDeck: nothing }, lexicons: { getLexicon: nothing },
      assignments: { get: nothing }, judge: { judge: nothing }, settings: () => ({}), now: () => new Date(),
    });
    const school = createSchoolAchievementProvider({ cardLadder, logger: { warn() {} } });
    const t = setup({ rules: { ...RULES, rules: [award('pearl-cards', { ...rule, match: { activity }, reward: { pearls: 1 } })] }, providers: [school] });
    const now = async () => {
      t.preview.invalidateAchievements();
      await t.payout.settleAll({ week: WEEK });
      return Promise.all(KIDS.map(async (id) => [lineOf(await t.preview.preview({ learnerId: id, week: WEEK }), 'pearl-cards').status, (await t.held(id)).pearls]));
    };
    const emptied = kind === 'status' ? path.join(folder('kid-a', 'deck-1'), 'status.yml') : path.join(folder('kid-a', 'deck-1'), 'days', `${DAY}.yml`);
    const whole = fs.readFileSync(emptied, 'utf8');
    fs.writeFileSync(emptied, '');
    const none = [kind === 'status' ? 'none' : 'pending', 0]; // kid-c has no flashcards at all, and the week is still open
    expect(await now()).toEqual([['indeterminate', 0], ['earned', 1], none]);
    fs.writeFileSync(emptied, whole);
    expect(await now()).toEqual([kind === 'status' ? ['none', 0] : ['earned', 1], ['earned', 1], none]);
  });

  it('a pearl is paid under its own ref, a shared gem has no private payout', async () => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 300 } });
    await t.settle('kid-a');
    expect(t.ledger('kid-a').find((e) => e.currency === 'pearls')).toMatchObject({ ref: `earn:kid-a:pearl-green:${WEEK}:on-time:pearls`, delta: 1, kind: 'earn' });
    expect(t.ledger('kid-a').find((e) => e.currency === 'gems')).toBeUndefined();
  });

  it('a three-way tie has one record: nothing to mint, live or dry', async () => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 300, 'kid-c': 300 } });
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toEqual(['kid-a', 'kid-b', 'kid-c']);
    expect((await t.held('kid-a')).gems).toBe(0);
    expect(await t.settle('kid-a', { dryRun: true })).toMatchObject({ wouldMint: [], skipped: 2 });
    expect((await t.settle('kid-a')).minted).toEqual([]);
  });

  it('a late score does not move a paid gem: kid-a keeps exactly one, kid-b gets none', async () => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 100 } });
    await t.settle('kid-a');
    t.state.rings = { 'kid-a': 300, 'kid-b': 900 };
    await t.settle('kid-b');
    await t.payout.settleAll({ week: WEEK });
    await t.settle('kid-b', { correction: { batch: 'b1', week: WEEK, actor: 'grown-up' } });
    expect((await t.held('kid-a')).gems).toBe(1);
    expect((await t.held('kid-b')).gems).toBe(0);
    expect(lineOf(await t.preview.preview({ learnerId: 'kid-b', week: WEEK }), 'gem-rings')).toMatchObject({ status: 'none', winners: ['kid-a'], decided: true });
  });

  it('a losing learner\'s settle records the winner, who is then paid from the record', async () => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 100 } });
    await t.settle('kid-b');
    expect(await t.record()).toEqual(['kid-a']);
    t.state.rings = { 'kid-a': 300, 'kid-b': 900 };
    await t.payout.settleAll({ week: WEEK });
    expect((await t.held('kid-a')).gems).toBe(1);
    expect((await t.held('kid-b')).gems).toBe(0);
  });

  it('two settles at once write one record and pay one gem', async () => {
    const t = setup({ rings: { 'kid-a': 300 } });
    await Promise.all([t.settle('kid-a'), t.settle('kid-a'), t.settle('kid-b')]);
    expect(await t.record()).toEqual(['kid-a']);
    expect(t.ledger('kid-a').filter((e) => e.currency === 'gems').map((e) => e.delta)).toEqual([1]);
  });

  it('winners recorded otherwise since this week was priced: the contest is held, the next settle pays from the record', async () => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 100 } });
    const week = await t.preview.preview({ learnerId: 'kid-a', week: WEEK });
    await t.store.decide({ week: WEEK, ruleId: 'gem-rings', contest: 'ring-contest', winners: ['kid-b'] });
    const stale = new PayoutService({
      preview: { preview: async () => week, roster: async () => ({ learners: [week] }), currentStudyDay: () => WEEK },
      economy: t.economy, contestResults: t.store, config: { catalog: () => ({ mode: 'live' }) }, logger: t.log.logger,
    });
    expect((await stale.settle({ learnerId: 'kid-a', week: WEEK })).held).toBe(1);
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    await t.payout.settleAll({ week: WEEK });
    expect((await t.held('kid-a')).gems).toBe(0);
    expect((await t.held('kid-b')).gems).toBe(1);
  });

  it('a contest nobody entered is not recorded', async () => {
    const t = setup({});
    await t.payout.settleAll({ week: WEEK });
    expect(fs.existsSync(t.file)).toBe(false);
  });
});

describe('what never records', () => {
  it('a dry run, by mode or by flag, writes no file and no coins', async () => {
    const t = setup({ rings: { 'kid-a': 300 } });
    const dry = await t.settle('kid-a', { dryRun: true });
    expect(dry.wouldMint.map((m) => [m.currency, m.amount])).toEqual([['silver', 2], ['pearls', 1], ['gems', 1]]);
    t.state.mode = 'dry-run';
    await t.payout.settleAll({ week: WEEK });
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('a week before awardsFrom never touches the store, and pays as it did', async () => {
    const refuse = async () => { throw new Error('must not be called'); };
    const old = '2026-12-21';
    for (const rules of [OLD_RULES, { ...OLD_RULES, awardsFrom: '2026-12-28', rules: OLD_RULES.rules.map((r) => ({ ...r, effective: { to: '2026-12-27' } })) }]) {
      const t = setup({ rules, rings: { 'kid-a': 300, 'kid-b': 300 }, results: { week: refuse, decide: refuse } });
      await t.payout.settleAll({ week: old });
      expect(await t.held('kid-a')).toEqual({ silver: 12, gems: 2, pearls: 0 });
      expect(await t.held('kid-b')).toEqual({ silver: 12, gems: 2, pearls: 0 });
      expect(t.ledger('kid-a').some((e) => e.meta?.share)).toBe(false);
      expect(t.log.of('economy.earnings.contest-results-unavailable')).toEqual([]);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('an open contest is not recorded', async () => {
    const t = setup({ rings: { 'kid-a': 300 }, now: '2027-01-09T19:59:00.000Z' });
    await t.settle('kid-a');
    expect(fs.existsSync(t.file)).toBe(false);
  });
});

describe('a store that fails', () => {
  it('unreadable: contests are indeterminate and held; silver and pearls still pay', async () => {
    const t = setup({ rings: { 'kid-a': 300 } });
    fs.mkdirSync(path.dirname(t.file), { recursive: true });
    fs.writeFileSync(t.file, 'gem-rings: [unclosed');
    const line = lineOf(await t.preview.preview({ learnerId: 'kid-a', week: WEEK }), 'gem-rings');
    expect(line).toMatchObject({ status: 'indeterminate', winners: [], decided: false, leader: false, amount: { silver: 0, gems: 0, pearls: 0 } });
    await t.settle('kid-a');
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    expect(t.log.of('economy.earnings.contest-results-unavailable')).not.toEqual([]);
    // Mended: the gem is paid.
    fs.writeFileSync(t.file, '{}\n');
    await t.settle('kid-a');
    expect((await t.held('kid-a')).gems).toBe(1);
  });

  it.each([
    ['cannot write', { week: async () => ({}), decide: async () => { throw new Error('disk full'); } }],
    ['is not wired', null],
  ])('a store that %s: the contest is held with a warning; silver and pearls still pay', async (_label, results) => {
    const t = setup({ rings: { 'kid-a': 300 }, results });
    const out = await t.settle('kid-a');
    expect(out.held).toBe(1);
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    expect(t.log.of('economy.payout.contest-not-recorded')).toEqual([expect.objectContaining({ level: 'warn', data: expect.objectContaining({ learnerId: 'kid-a', ruleId: 'gem-rings' }) })]);
  });
});

describe('a workout not final when the ring contest closes', () => {
  const MIN = 60_000;
  const session = (id, kid, start, minutes, rings) => ({ sessionId: id, startTime: Date.parse(start), durationMs: minutes * MIN, participants: { [kid]: { rings } } });

  it('delays the ring gem until it is final; the final rings decide', async () => {
    const sessions = [
      session('s1', 'kid-a', '2027-01-08T20:00:00Z', 30, 300),
      session('s2', 'kid-b', '2027-01-09T19:30:00Z', 29, 200), // still riding at noon
    ];
    const t = setup({ now: NOON, ringEvidence: (state) => createFitnessRingsProvider({
      sessions: { listSessions: async () => sessions }, timezone: TZ, isInWindow: () => true, now: () => Date.parse(state.now),
      studyDayFor: (at) => studyDayForInstant(at.getTime(), { timezone: TZ, boundaryHour: 4 }),
    }) });
    await t.payout.settleAll({ week: WEEK });
    expect(fs.existsSync(t.file)).toBe(false);
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    expect(lineOf(await t.preview.preview({ learnerId: 'kid-a', week: WEEK }), 'gem-rings')).toMatchObject({ status: 'pending', leader: true });
    // The ride goes on for 20 minutes and passes kid-a.
    sessions[1] = session('s2', 'kid-b', '2027-01-09T19:30:00Z', 50, 400);
    t.state.now = '2027-01-09T21:00:00.000Z';
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toEqual(['kid-b']);
    expect((await t.held('kid-a')).gems).toBe(0);
    expect((await t.held('kid-b')).gems).toBe(1);
  });

  it('a most-improved contest waits the same way', async () => {
    const rules = { awardsFrom: '2026-12-28', rules: [award('gem-improved', { kind: 'activity-contest', match: { activity: 'ring-improved' }, tie: { gems: 'split' }, reward: { gems: 1 } })] };
    const contest = (settled) => ({ 'ring-improved': { standings: [{ learnerId: 'kid-a', score: 5 }], closed: true, settled } });
    const t = setup({ rules, achievements: contest(false) });
    await t.settle('kid-a', { fresh: true });
    expect(fs.existsSync(t.file)).toBe(false);
    t.state.contests = contest(true);
    await t.settle('kid-a', { fresh: true });
    expect((await t.held('kid-a')).gems).toBe(1);
  });
});

describe('ring standings from real session files', () => {
  const DAY = '2027-01-09'; // Saturday
  const ringsFromFiles = (state) => {
    const store = new YamlSessionDatastore({ mediaRoot: path.join(root, 'media'), configService: { getHouseholdPath: (rel) => path.join(root, rel), getHouseholdTimezone: () => TZ } });
    return createFitnessRingsProvider({
      sessions: {
        listSessions: ({ from, to }) => store.findInRange(from, to, 'home'),
        listUnread: ({ from, to, listed }) => store.findUnread(from, to, 'home', listed),
      },
      timezone: TZ, isInWindow: () => true, now: () => Date.parse(state.now), studyDayFor: (at) => studyDayForInstant(at.getTime(), { timezone: TZ, boundaryHour: 4 }),
    });
  };
  const put = (id, text) => {
    const dir = path.join(root, 'fitness/log', DAY);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.yml`), text);
  };
  const ride = (id, kid, start, seconds, rings) => put(id, `version: 3
sessionId: "${id}"
session:
  start: ${DAY} ${start}
${seconds == null ? '' : `  duration_seconds: ${seconds}\n`}timezone: ${TZ}
participants:
  ${kid}: {display_name: ${kid}}
summary:
  participants:
    ${kid}: {rings: ${rings}}
strava: {name: ride}
`);
  const gemLine = async (t, id = 'kid-a') => lineOf(await t.preview.preview({ learnerId: id, week: WEEK }), 'gem-rings');

  it('a ride started just before noon and first saved at 12:00:20 is waited for, and wins', async () => {
    const t = setup({ now: '2027-01-09T20:00:05.000Z', ringEvidence: ringsFromFiles });
    ride('20270109090000', 'kid-a', '9:00:00 am', 1800, 300);
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toBeNull();
    expect(await gemLine(t)).toMatchObject({ status: 'pending', note: 'Waiting for the last results' });
    ride('20270109115920', 'kid-b', '11:59:20 am', 60, 5); // written at 12:00:20
    t.state.now = '2027-01-09T20:09:59.000Z';
    await t.payout.settleAll({ week: WEEK });
    t.state.now = '2027-01-09T20:10:00.000Z';
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toBeNull();
    expect(await gemLine(t)).toMatchObject({ status: 'pending', note: 'Leading — waiting for a workout to finish' });
    ride('20270109115920', 'kid-b', '11:59:20 am', 2400, 900);
    fs.rmSync(path.join(root, 'fitness/log/_index'), { recursive: true, force: true }); // the app's own save drops the day from the index
    t.state.now = '2027-01-09T21:30:00.000Z';
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toEqual(['kid-b']);
    expect((await t.held('kid-a')).gems).toBe(0);
    expect((await t.held('kid-b')).gems).toBe(1);
  });

  it('a session file that cannot be parsed holds the gem; once it is repaired, even in place, the right rider wins', async () => {
    const t = setup({ now: '2027-01-09T20:30:00.000Z', ringEvidence: ringsFromFiles });
    ride('20270109090000', 'kid-a', '9:00:00 am', 1800, 300);
    put('20270109100000', 'participants: [unclosed\n');
    await t.payout.settleAll({ week: WEEK });
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toBeNull();
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    ride('20270109100000', 'kid-b', '10:00:00 am', 1800, 900); // same folder time: the month index still lacks it
    await t.payout.settleAll({ week: WEEK });
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toEqual(['kid-b']);
    expect((await t.held('kid-a')).gems + (await t.held('kid-b')).gems).toBe(1);
  });

  it('a file that stays broken, or a ride that never ended, holds the gem for six hours, not for good', async () => {
    const t = setup({ now: '2027-01-10T01:59:00.000Z', ringEvidence: ringsFromFiles });
    ride('20270109090000', 'kid-a', '9:00:00 am', null, 300);
    put('20270109100000', 'participants: [unclosed\n');
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toBeNull();
    t.state.now = '2027-01-10T02:00:00.000Z';
    await t.payout.settleAll({ week: WEEK });
    expect(await t.record()).toEqual(['kid-a']);
    expect((await t.held('kid-a')).gems).toBe(1);
  });
});

describe('evidence that changes or fails between settles', () => {
  it('standings that fail hold the contest; once they read again it pays once', async () => {
    let broken = true;
    const t = setup({ ringEvidence: () => ({ standings: async ({ learnerIds }) => {
      if (broken) throw new Error('disk gone');
      return learnerIds.map((learnerId) => ({ learnerId, rings: learnerId === 'kid-a' ? 300 : 0, sessions: [], settled: true }));
    } }) });
    await t.payout.settleAll({ week: WEEK });
    expect(fs.existsSync(t.file)).toBe(false);
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 0, pearls: 1 });
    broken = false;
    await t.payout.settleAll({ week: WEEK });
    await t.payout.settleAll({ week: WEEK });
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 1, pearls: 1 });
  });

  it('two settles at once that saw different leaders record one winner and pay one gem', async () => {
    let reads = 0;
    const t = setup({ ringEvidence: () => ({ standings: async ({ learnerIds }) => {
      reads += 1;
      const leader = reads === 1 ? 'kid-a' : 'kid-b';
      return learnerIds.map((learnerId) => ({ learnerId, rings: learnerId === leader ? 300 : 0, sessions: [], settled: true }));
    } }) });
    const both = await Promise.all([t.settle('kid-a'), t.settle('kid-b')]);
    expect(reads).toBe(2);
    expect(both.map((r) => r.held).sort()).toEqual([0, 1]);
    const [winner, ...others] = await t.record();
    expect(others).toEqual([]);
    await t.payout.settleAll({ week: WEEK });
    for (const id of KIDS) expect((await t.held(id)).gems).toBe(id === winner ? 1 : 0);
  });
});

describe('a contest rule saved under a new id', () => {
  const renamed = (over = {}) => ({ ...RULES, rules: [...RULES.rules.slice(0, 2), award('gem-rings-v2', { kind: 'ring-contest', tie: { gems: 'split' }, reward: { gems: 1 }, ...over })] });

  it.each([['another leader', { 'kid-a': 300, 'kid-b': 900 }], ['the same leader', { 'kid-a': 300, 'kid-b': 100 }]])('pays no second gem that week (%s), and the preview says so', async (_label, rings) => {
    const t = setup({ rings: { 'kid-a': 300, 'kid-b': 100 } });
    await t.payout.settleAll({ week: WEEK });
    const again = setup({ rules: renamed(), rings });
    const leader = rings['kid-b'] > 300 ? 'kid-b' : 'kid-a';
    expect(lineOf(await again.preview.preview({ learnerId: leader, week: WEEK }), 'gem-rings-v2'))
      .toMatchObject({ status: 'indeterminate', amount: { gems: 0 }, leader: false, decidedUnder: 'gem-rings', note: 'Already decided this week under another rule' });
    expect((await again.settle(leader)).held).toBe(1);
    await again.payout.settleAll({ week: WEEK });
    expect((await again.held('kid-a')).gems).toBe(1);
    expect((await again.held('kid-b')).gems).toBe(0);
    expect(Object.keys(await again.store.week(WEEK))).toEqual(['gem-rings']);
    expect(again.log.of('economy.payout.contest-under-another-rule').filter((e) => e.data.learnerId === leader))
      .toEqual([expect.objectContaining({ level: 'warn', data: expect.objectContaining({ ruleId: 'gem-rings-v2', recordedUnder: 'gem-rings' }) })]);
  });

  it('is held too when the old rule records it after this week was priced', async () => {
    const t = setup({ rules: renamed(), rings: { 'kid-a': 300 } });
    const week = await t.preview.preview({ learnerId: 'kid-a', week: WEEK });
    await t.store.decide({ week: WEEK, ruleId: 'gem-rings', contest: 'ring-contest', winners: ['kid-a'] });
    const stale = new PayoutService({
      preview: { preview: async () => week, roster: async () => ({ learners: [week] }), currentStudyDay: () => WEEK },
      economy: t.economy, contestResults: t.store, config: { catalog: () => ({ mode: 'live' }) }, logger: t.log.logger,
    });
    expect((await stale.settle({ learnerId: 'kid-a', week: WEEK })).held).toBe(1);
    expect((await t.held('kid-a')).gems).toBe(0);
    expect(t.log.of('economy.payout.contest-under-another-rule')).toHaveLength(1);
  });

  it('a successor from the next Monday pays the next week', async () => {
    const next = '2027-01-11';
    const rules = { ...RULES, rules: [
      { ...RULES.rules[2], effective: { from: '2026-12-28', to: '2027-01-10' } },
      { ...renamed().rules[2], effective: { from: next } },
    ] };
    const t = setup({ rules, rings: { 'kid-a': 300 }, now: '2027-01-17T18:00:00.000Z' });
    await t.payout.settleAll({ week: WEEK });
    await t.payout.settleAll({ week: next });
    expect((await t.held('kid-a')).gems).toBe(2);
    expect(Object.keys(await t.store.week(next))).toEqual(['gem-rings-v2']);
  });

  it('a silver-only rule beside the gem rule is a prize of its own: both pay', async () => {
    const rules = { ...RULES, rules: [...RULES.rules, { id: 'silver-rings', kind: 'ring-contest', tie: 'all', reward: { silver: 5 } }] };
    const t = setup({ rules, rings: { 'kid-a': 300 } });
    await t.payout.settleAll({ week: WEEK });
    expect(await t.held('kid-a')).toEqual({ silver: 7, gems: 1, pearls: 1 });
  });
});

describe('a payment that fails', () => {
  const failing = (t, broken) => {
    const mint = t.economy.mint.bind(t.economy);
    return vi.spyOn(t.economy, 'mint').mockImplementation(async (id, entry) => {
      const code = broken(entry);
      if (code) throw Object.assign(new Error(`refused: ${code}`), { code });
      return mint(id, entry);
    });
  };

  it('does not stop the lines after it: counted, warned once, paid when it works again', async () => {
    const t = setup({ rings: { 'kid-a': 300 } });
    let down = true;
    failing(t, (e) => down && e.currency === 'pearls' && 'UNKNOWN_CURRENCY');
    const out = await t.settle('kid-a');
    expect(out.failed).toBe(1);
    expect(out.minted.map((m) => m.currency)).toEqual(['silver', 'gems']);
    await t.settle('kid-a');
    const warned = t.log.of('economy.payout.mint-failed');
    expect(warned).toEqual([expect.objectContaining({ level: 'warn', data: expect.objectContaining({ learnerId: 'kid-a', ruleId: 'pearl-green', currency: 'pearls', amount: 1, code: 'UNKNOWN_CURRENCY' }) })]);
    expect(t.log.of('economy.payout.settled')[0].data.failed).toBe(1);
    down = false;
    expect(await t.settle('kid-a')).toMatchObject({ failed: 0, minted: [expect.objectContaining({ currency: 'pearls' })] });
    expect(await t.held('kid-a')).toEqual({ silver: 2, gems: 1, pearls: 1 });
  });

  it('a corrupt ledger still stops the settle and is thrown', async () => {
    const t = setup({ rings: { 'kid-a': 300 } });
    const mint = failing(t, () => 'CORRUPT_LEDGER');
    await expect(t.settle('kid-a')).rejects.toMatchObject({ code: 'CORRUPT_LEDGER' });
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('a ring line whose first workout fails waits with its later workouts, so each keeps its own entry', async () => {
    const mint = vi.fn(async () => { throw new Error('refused'); });
    const session = (n) => ({ sessionId: `s${n}`, startMs: n, endMs: n, rings: 100, title: null, final: true });
    const week = { windows: { school: { from: WEEK } }, lines: [{
      ruleId: 'rings', kind: 'ring-threshold', status: 'earned', ref: 'r', amount: { silver: 2 }, sessions: [session(1), session(2)],
      priced: { rate: { rings: 100, silver: 1 }, thresholds: [], multiplier: 1 },
    }] };
    const payout = new PayoutService({
      preview: { preview: async () => week, roster: async () => ({ learners: [week] }), currentStudyDay: () => WEEK },
      economy: { mint, getHistory: async () => [] }, config: { catalog: () => ({ mode: 'live' }) }, logger: recorder().logger,
    });
    expect(await payout.settle({ learnerId: 'kid-a', week: WEEK })).toMatchObject({ failed: 1, minted: [] });
    expect(mint).toHaveBeenCalledTimes(1);
  });
});

describe('payoutMeta for awards', () => {
  it('names the other winners of a shared contest, and nobody for one winner', () => {
    const line = { kind: 'activity-contest', count: 1, evidence: [], winners: ['kid-a', 'kid-b', 'kid-c'] };
    expect(payoutMeta(line, 'kid-b')).toEqual({ kind: 'activity-contest', count: 1, share: { of: 3, with: ['kid-a', 'kid-c'] } });
    expect(payoutMeta({ ...line, winners: ['kid-b'] }, 'kid-b')).toEqual({ kind: 'activity-contest', count: 1 });
  });
  it('keeps a variety line\'s games', () => {
    expect(payoutMeta({ kind: 'activity-variety', count: 1, evidence: [{ game: 'chess', day: WEEK, state: 'done' }, { game: 'race', day: WEEK, state: 'done' }] }))
      .toEqual({ kind: 'activity-variety', count: 1, games: ['chess', 'race'] });
  });
  it('keeps the paid milestones\' levels beside their items, only when there are any', () => {
    const item = (key, over) => ({ key, day: WEEK, label: key, level: null, state: 'paid', ...over });
    expect(payoutMeta({ kind: 'milestone', count: 2, evidence: [item('a', { level: 5 }), item('b'), item('c', { level: 9, state: 'over-cap' })] }))
      .toEqual({ kind: 'milestone', count: 2, items: ['a', 'b'], levels: [5, null] });
    expect(payoutMeta({ kind: 'milestone', count: 1, evidence: [item('a')] })).toEqual({ kind: 'milestone', count: 1, items: ['a'] });
  });
});

it('settles the configured certification goal once for mixed tiers and a retry without any game award', async () => {
  const entries = ['bronze', 'silver', 'gold', 'bronze', 'gold'].map((metal, i) => ({
    scoreId: 'song', unitId: String(i), at: WEEK + 'T20:00:00.000Z', metal,
  }));
  const provider = createPianoAchievementProvider({ medallionLog: {
    readForWeek: id => ({ entries: id === 'kid-a' ? [...entries, entries[0]] : [] }),
  } });
  const t = setup({ rules: { awardsFrom: WEEK, rules: [certificationGoal(WEEK)] }, providers: [provider] });
  await t.settle('kid-a');
  expect(await t.held('kid-a')).toEqual({ silver: 0, gems: 0, pearls: 1 });
  expect((await t.settle('kid-a')).minted).toEqual([]);
  expect(payoutMeta(lineOf(await t.preview.preview({ learnerId: 'kid-a', week: WEEK }), 'pearl-certifications')))
    .toEqual({ kind: 'activity-variety', activity: 'piano-certifications', count: 1, certifications: 5 });
});
