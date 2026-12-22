// @vitest-environment node
// The weekly coin contests and the Whole Piece pearl, end to end: takes saved
// through the coach service to real files, read by the piano's provider,
// merged, then priced.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PianoLearnCoachService } from '../../../../learning/piano/server/application/PianoLearnCoachService.mjs';
import { PianoPolishReward } from '../../../../learning/piano/server/application/PianoPolishReward.mjs';
import { YamlPianoAttemptStore } from '../../../../learning/piano/server/adapters/persistence/YamlPianoAttemptStore.mjs';
import { YamlPianoLearnCoachStore } from '../../../../learning/piano/server/adapters/persistence/YamlPianoLearnCoachStore.mjs';
import { YamlPianoStudioDatastore } from '../../../../learning/piano/server/adapters/YamlPianoStudioDatastore.mjs';
import { createPianoAchievementProvider } from '../../../../learning/piano/server/application/PianoAchievementProvider.mjs';
import { createPianoCoinLog } from '../../../../learning/piano/server/composition/coinLog.mjs';
import { createPianoPieceLog } from '../../../../learning/piano/server/composition/pieceLog.mjs';
import { createCoachPlan } from '#shared/music/learnCoach.mjs';
import { OLD_SILVER_POLICY } from '../../../../../shared/music/__fixtures__/oldSilverPolicy.mjs';
import { validateRuleset, evaluateEarnings } from '../domain/earnings/index.mjs';
import { CompositeAchievementEvidence } from './CompositeAchievementEvidence.mjs';

const H = 3_600_000;
const WEEK = { from: '2026-11-02', to: '2026-11-08' };
const FROM = Date.parse('2026-11-02T04:00:00Z');
const END = FROM + 7 * 24 * H;
const KIDS = ['kid-a', 'kid-b'];
const SCORE = 'files:sheets/minuet.mxl';
const KEY = 'files-sheets-minuet-mxl';
const TUESDAY = '2026-11-03T18:00:00.000Z';
const studyDay = (ms) => new Date(ms - 4 * H).toISOString().slice(0, 10);
const logger = { info() {}, warn: vi.fn(), error() {}, debug() {} };
const READ = { learnerIds: KIDS, week: WEEK, schoolMs: { fromMs: FROM, toMs: END }, ringMs: { fromMs: FROM, toMs: FROM + 5.5 * 24 * H }, contestClosed: true, today: '2026-11-09', studyDay };

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'coin-contests-')); logger.warn.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

/** Passages as `{ id: [firstBar, lastBar] }`. */
const planOf = (passages, scoreId = SCORE) => createCoachPlan({ scoreId, fingerprint: 'content-a', tempoMap: [{ onsetQuarter: 0, bpm: 100 }], certification: OLD_SILVER_POLICY,
  segments: Object.entries(passages).map(([id, [inMeasure, outMeasure]]) => ({ id, inMeasure, outMeasure, playableParts: ['rh', 'lh'] })) });
const TWO = planOf({ a: [0, 3], b: [4, 7] });

/** One running server: the coach and the provider share its logs. `clock.ms` is its time. */
function server({ ms = END + 2 * H, coinLog = null } = {}) {
  const clock = { ms };
  const now = () => clock.ms;
  const configService = { getDataDir: () => root, getUserProfile: (id) => (KIDS.includes(id) ? { username: id } : null), getUserDir: (id) => path.join(root, 'users', id), getHouseholdAppConfig: () => ({}) };
  const usersDir = path.join(root, 'users');
  const told = vi.fn();
  const datastore = new YamlPianoStudioDatastore({ configService, logger });
  const attemptStore = new YamlPianoAttemptStore({ usersDir, clock: () => new Date(now()) });
  const pieceLog = createPianoPieceLog({ configService, logger, onEvidenceChanged: told });
  const coins = coinLog ?? createPianoCoinLog({ configService, logger, onEvidenceChanged: told, now });
  const service = new PianoLearnCoachService({ datastore, attemptStore, receiptStore: new YamlPianoLearnCoachStore({ usersDir }), clock: () => new Date(now()), timezone: 'UTC',
    logger, pieceLog, coinLog: coins, skipping: { default: 'open' } });
  const provider = createPianoAchievementProvider({ gameHistory: { readGames: async () => ({ games: [], unread: [], fresh: false }) }, attemptStore, rungLog: { list: () => [] }, pieceLog, coinLog: coins, logger, now });
  let takes = 0;
  /** One saved take of a plan's step, at `iso`. */
  const play = async (kid, plan, unit, skill, iso = TUESDAY, result = {}) => {
    const back = clock.ms;
    clock.ms = Date.parse(iso);
    const task = plan.tasks.find((item) => item.passageId === unit && item.skill === skill);
    if (!task) throw new Error(`no step ${unit} ${skill}`);
    const attempt_id = `${kid}-${clock.ms}-${takes += 1}`;
    attemptStore.save(kid, { attempt_id, status: 'completed', score: 1, purpose: 'practice', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, verdict: { passed: true },
      diagnostics: { expected_notes: 10, matched_notes: 10, wrong_notes: 0, missed_notes: 0 }, prompt: { exercise_id: plan.scoreId },
      context: { inputContractVersion: 'onsets-v1', learnCoachTask: task }, ...result });
    const body = { plan, event: { id: attempt_id, type: 'outcome', profileId: kid, task } };
    try { return { body, saved: await service.record(kid, KEY, body) }; } finally { clock.ms = back; }
  };
  /** Score tempo is earned on two passing takes. */
  const gold = async (kid, plan, unit, iso) => { await play(kid, plan, unit, 'mastery', iso); await play(kid, plan, unit, 'mastery', iso); };
  const entries = (kid = 'kid-a') => coins.list(kid).map((entry) => `${entry.unitId} ${entry.metal}`);
  return { clock, service, provider, pieceLog, coins, datastore, told, play, gold, entries };
}

const contest = (metal) => ({ id: `coins-${metal}`, kind: 'activity-contest', match: { activity: `coins-${metal}` }, reward: { gems: 1 }, tie: 'split', effective: { from: WEEK.from }, gem: { category: `coins-${metal}` } });
const wholePiece = { id: 'whole-piece', kind: 'milestone', match: { activity: 'piano-whole-piece' }, cap: { count: 1 }, reward: { pearls: 1 }, effective: { from: WEEK.from }, gem: { category: 'whole-piece' } };
const RULES = [contest('bronze'), contest('silver'), contest('gold'), wholePiece];

/** Each learner's lines by rule id, once the week and its grace are over. */
async function price({ provider }, args = READ) {
  const evidence = await new CompositeAchievementEvidence({ providers: [provider], logger }).week(args);
  const ruleset = validateRuleset({ revision: 1, rules: RULES, awardsFrom: WEEK.from });
  return Object.fromEntries(KIDS.map((learnerId) => [learnerId, Object.fromEntries(evaluateEarnings({
    ruleset, learnerId, contests: evidence.contests, contestClosed: true, graceOver: { school: true, rings: true }, today: args.today,
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, achievements: { ...evidence.learners[learnerId], unavailable: evidence.unavailable } },
    windows: { school: args.week, rings: { from: new Date(FROM).toISOString(), to: new Date(FROM + 5.5 * 24 * H).toISOString() } },
  }).lines.map((line) => [line.ruleId, line]))]));
}
const statuses = async (s, metal = 'bronze') => { const lines = await price(s); return KIDS.map((kid) => lines[kid][`coins-${metal}`].status); };
const scores = async (s, args = READ) => {
  const { contests } = await s.provider.week(args);
  return Object.fromEntries(['bronze', 'silver', 'gold'].map((metal) => [metal, contests[`coins-${metal}`].standings.map((row) => row.score)]));
};
const coinFile = (kid) => path.join(root, 'users', kid, 'apps/piano/coin-log.yml');
/** Every read of this file fails, as for one the server may not open. */
function failToRead(locked) {
  const real = fs.readFileSync;
  return vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (file === locked) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return real(file, ...rest);
  });
}

describe('coins from takes to gems', () => {
  it('a passage pays Bronze, a join Silver, and either pays Gold', async () => {
    const s = server({ ms: END + 7 * H });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [0, 0], gold: [0, 0] });
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [1, 0], gold: [0, 0] });
    await s.gold('kid-a', TWO, 'a');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [1, 0], gold: [1, 0] });
    expect(s.coins.list('kid-a')[0]).toEqual({ at: TUESDAY, scoreId: SCORE, unitId: 'a', metal: 'bronze', start: 0, end: 3, fingerprint: 'content-a' });
    s.clock.ms += H; // kid-b has no log: the first hour is waited out
    const lines = await price(s);
    expect(lines['kid-a']['coins-bronze']).toMatchObject({ status: 'earned', amount: { gems: 1 }, winners: ['kid-a'], evidence: [{ value: 2, unit: 'coins' }] });
    expect(lines['kid-b']['coins-bronze']).toMatchObject({ status: 'none' });
    expect(s.told).toHaveBeenCalledWith('piano.coin-log');
  });

  it('a join below the top pays Gold too', async () => {
    const s = server();
    const plan = planOf({ a: [0, 3], b: [4, 7], c: [8, 11] });
    await s.gold('kid-a', plan, 'join:a:b');
    expect(s.entries()).toEqual(['join:a:b silver', 'join:a:b gold']);
  });

  it('a certified unit played again, a replayed save, a failed take and a selection add nothing', async () => {
    const s = server();
    const { body } = await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'a', 'silver', '2026-11-04T18:00:00.000Z');
    await s.service.record('kid-a', KEY, structuredClone(body));
    await s.play('kid-a', TWO, 'b', 'silver', TUESDAY, { criteria: { completeness: 0.4, cleanliness: 1, placement: 1 }, verdict: { passed: false } });
    await s.service.record('kid-a', KEY, { plan: TWO, event: { id: 'pick', type: 'selection', profileId: 'kid-a', task: TWO.tasks.find((task) => task.passageId === 'b' && task.skill === 'silver') } });
    expect(s.entries()).toEqual(['a bronze']);
  });

  it('credit from before the coach never becomes a coin', async () => {
    const s = server();
    s.datastore.savePractice('kid-a', KEY, { learn: { passages: { a: { complete: true } } } });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(s.entries()).toEqual(['b bronze']);
  });

  it('counts by the study day: 3 am Monday is still the old week, 4 am is the new one', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver', '2026-11-09T03:00:00.000Z');
    await s.play('kid-a', TWO, 'b', 'silver', '2026-11-09T04:00:00.000Z');
    expect((await scores(s)).bronze).toEqual([1, 0]);
    const next = { ...READ, week: { from: '2026-11-09', to: '2026-11-15' }, schoolMs: { fromMs: END, toMs: END + 7 * 24 * H }, today: '2026-11-10' };
    expect((await scores(s, next)).bronze).toEqual([1, 0]);
    expect((await s.provider.week(next)).contests['coins-bronze'].closed).toBe(false);
  });

  it('a tie shares the gem', async () => {
    const s = server({ ms: END + 7 * H });
    for (const kid of KIDS) await s.play(kid, TWO, 'a', 'silver');
    const lines = await price(s);
    for (const kid of KIDS) expect(lines[kid]['coins-bronze']).toMatchObject({ status: 'earned', amount: { gems: 0.5 }, winners: KIDS });
  });

  it('a log that throws never fails the take', async () => {
    const s = server({ coinLog: { note() { throw new Error('boom'); } } });
    const { saved } = await s.play('kid-a', TWO, 'a', 'silver');
    expect(saved.state.summary.silver).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith('piano.learn.coins-not-noted', expect.objectContaining({ userId: 'kid-a', error: 'boom' }));
  });

  it('a write the disk refuses never fails the take, and tells nobody of a coin', async () => {
    const s = server();
    const open = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => {
      if (String(file).includes('coin-log')) throw new Error('ENOSPC');
      return open(file, ...rest);
    });
    const { saved } = await s.play('kid-a', TWO, 'a', 'silver');
    expect(saved.state.summary.silver).toBe(1);
    expect(fs.existsSync(coinFile('kid-a'))).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('piano.coin-log.append-failed', expect.objectContaining({ userId: 'kid-a', error: 'ENOSPC' }));
    expect(s.told).not.toHaveBeenCalledWith('piano.coin-log');
  });

  it('an entry with a bad date or metal is ignored and reported once', async () => {
    const s = server({ ms: END + 7 * H });
    await s.play('kid-a', TWO, 'a', 'silver');
    const good = fs.readFileSync(coinFile('kid-a'), 'utf8');
    fs.writeFileSync(coinFile('kid-a'), `${good}  - { at: someday, scoreId: x, unitId: b, metal: bronze }\n  - { at: "${TUESDAY}", scoreId: x, unitId: b, metal: tin }\n  - null\n`);
    await s.provider.week(READ);
    s.clock.ms += H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
    expect((await scores(s)).bronze).toEqual([1, 0]);
    expect(logger.warn.mock.calls.filter(([name]) => name === 'piano.achievements.coin-ignored')).toHaveLength(3);
  });
});

describe('an edited plan', () => {
  it('pays nothing for bars already earned under a passage it no longer has', async () => {
    const s = server();
    for (const unit of ['a', 'b', 'join:a:b']) await s.play('kid-a', TWO, unit, 'silver');
    await s.gold('kid-a', TWO, 'a');
    const before = s.entries();
    // The first passage split in two, then the whole piece as one passage, then the first passage renamed.
    const split = planOf({ a1: [0, 1], a2: [2, 3], b: [4, 7] });
    for (const unit of ['a1', 'a2', 'join:a1:a2', 'join:a1:b']) await s.play('kid-a', split, unit, 'silver');
    await s.gold('kid-a', split, 'a1');
    await s.play('kid-a', planOf({ whole: [0, 7] }), 'whole', 'silver');
    const renamed = planOf({ intro: [0, 3], b: [4, 7] });
    await s.play('kid-a', renamed, 'intro', 'silver');
    await s.play('kid-a', renamed, 'join:intro:b', 'silver');
    // A kept id with other bars has had its one coin.
    await s.play('kid-a', planOf({ a: [8, 11], b: [4, 7] }), 'a', 'silver');
    expect(s.entries()).toEqual(before);
  });

  it('still pays for bars and joins that are new', async () => {
    const s = server();
    for (const unit of ['a', 'b', 'join:a:b']) await s.play('kid-a', TWO, unit, 'silver');
    const longer = planOf({ a: [0, 3], b: [4, 7], c: [8, 11] });
    await s.play('kid-a', longer, 'c', 'silver');
    await s.play('kid-a', longer, 'join:a:c', 'silver');
    expect(s.entries().slice(3)).toEqual(['c bronze', 'join:a:c silver']);
  });

  it('a unit still in the plan never blocks another: the longer join first, then the one inside it', async () => {
    const s = server();
    const plan = planOf({ a: [0, 3], b: [4, 7], c: [8, 11] });
    for (const unit of ['a', 'b', 'c', 'join:a:c', 'join:a:b']) await s.play('kid-a', plan, unit, 'silver');
    expect(s.entries().slice(3)).toEqual(['join:a:c silver', 'join:a:b silver']);
  });
});

describe('a coin log that cannot be seen never decides a gem', () => {
  /** kid-b leads; the server has read the week for longer than an hour. */
  const ready = async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    for (const unit of ['a', 'b']) await s.play('kid-b', TWO, unit, 'silver');
    await s.provider.week(READ);
    s.clock.ms += H;
    expect(await statuses(s)).toEqual(['none', 'earned']);
    return s;
  };

  it('unreadable, cut short or gone holds it for six hours after the close, then the others are judged', async () => {
    const s = await ready();
    const file = coinFile('kid-b');
    const text = fs.readFileSync(file, 'utf8');
    const ways = {
      unreadable: () => { const spy = failToRead(file); return () => spy.mockRestore(); },
      empty: () => { fs.writeFileSync(file, ''); return () => fs.writeFileSync(file, text); },
      gone: () => { fs.renameSync(file, `${file}-x`); return () => fs.renameSync(`${file}-x`, file); },
    };
    for (const [name, spoil] of Object.entries(ways)) {
      const restore = spoil();
      try {
        s.clock.ms = END + 6 * H - 1;
        expect(await statuses(s), name).toEqual(['pending', 'pending']);
        s.clock.ms = END + 6 * H;
        expect(await statuses(s), name).toEqual(['earned', 'none']);
      } finally { restore(); }
      s.clock.ms = END + 3 * H;
      expect(await statuses(s), name).toEqual(['none', 'earned']);
    }
  });

  it('a take saved while the log is gone does not start it again from nothing', async () => {
    const s = await ready();
    const file = coinFile('kid-b');
    fs.renameSync(file, `${file}-x`);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    expect(fs.existsSync(file)).toBe(false);
    fs.renameSync(`${file}-x`, file);
    expect(s.entries('kid-b')).toEqual(['a bronze', 'b bronze']);
  });

  it('a player with no log has no coins and holds nothing, once the server has been up an hour', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    expect(await statuses(s)).toEqual(['pending', 'pending']); // a restart cannot yet tell none from missing
    s.clock.ms += H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
    // A server first started on the Wednesday waits its hour too, and then decides.
    const restarted = server({ ms: END + 60 * H });
    expect(await statuses(restarted)).toEqual(['pending', 'pending']);
    restarted.clock.ms += H - 1;
    expect(await statuses(restarted)).toEqual(['pending', 'pending']);
    restarted.clock.ms += 1;
    expect(await statuses(restarted)).toEqual(['earned', 'none']);
  });

  it('a server where every player has a log settles at once', async () => {
    const s = server();
    for (const kid of KIDS) await s.play(kid, TWO, 'a', 'silver');
    await s.play('kid-b', TWO, 'b', 'silver');
    expect(await statuses(server())).toEqual(['none', 'earned']);
  });
});

describe('Whole Piece, one pearl a week', () => {
  const pearl = async (s, kid = 'kid-a') => (await price(s))[kid]['whole-piece'];
  const shown = (line) => line.evidence.filter((item) => item.state === 'paid').map((item) => item.level);

  it('Bronze: the take that certifies the last passage, and not one before it', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    expect(await pearl(s)).toMatchObject({ status: 'none' });
    await s.play('kid-a', TWO, 'b', 'silver');
    const line = await pearl(s);
    expect(line).toMatchObject({ status: 'earned', amount: { pearls: 1 }, evidence: [{ key: `bronze:${SCORE}`, day: '2026-11-03', label: 'Minuet all Bronze', level: 'bronze' }] });
    // The piano-piece milestone still pays for Silver and Gold alone.
    expect((await s.provider.week(READ)).learners['kid-a'].milestones['piano-piece']).toEqual([]);
  });

  it('Silver, then Gold, of a piece whose Bronze was the week before', async () => {
    const s = server();
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver', '2026-10-28T18:00:00.000Z');
    expect(await pearl(s)).toMatchObject({ status: 'none' });
    await s.gold('kid-a', TWO, 'a');
    await s.gold('kid-a', TWO, 'b');
    expect(shown(await pearl(s))).toEqual(['gold']);
    await s.play('kid-a', TWO, 'join:a:b', 'silver', '2026-11-02T18:00:00.000Z');
    expect(shown(await pearl(s))).toEqual(['silver']); // the earlier day is the one paid
  });

  it('a one-passage piece reaches Bronze and Silver in one take: one pearl, shown as Silver', async () => {
    const s = server();
    await s.play('kid-a', planOf({ all: [0, 7] }), 'all', 'silver');
    expect(s.entries()).toEqual(['all bronze']);
    const line = await pearl(s);
    expect(line).toMatchObject({ status: 'earned', count: 1, amount: { pearls: 1 } });
    expect(shown(line)).toEqual(['silver']);
    expect(line.evidence.map((item) => [item.level, item.state])).toEqual([['silver', 'paid'], ['bronze', 'over-cap']]);
  });

  it('a diamond from a Polish run', async () => {
    const s = server();
    for (const unit of ['a', 'b']) await s.gold('kid-a', TWO, unit, '2026-10-28T18:00:00.000Z');
    vi.useFakeTimers({ now: Date.parse(TUESDAY), toFake: ['Date'] });
    try {
      const run = { scoreId: SCORE, tempoMult: 1, metronome: true, completed: true, mixed: false, parts: [0, 1], activeParts: [0, 1], base: 97, allGreen: true };
      const result = new PianoPolishReward({ pieceLog: s.pieceLog, logger }).evaluate({ userId: 'kid-a', scoreKey: KEY, run, record: s.datastore.getPractice('kid-a', KEY) });
      expect(result).toMatchObject({ newDiamond: true });
    } finally { vi.useRealTimers(); }
    const line = await pearl(s);
    expect(shown(line)).toEqual(['diamond']);
    expect(line.evidence).toMatchObject([{ key: `diamond:${SCORE}`, label: 'Minuet Polish diamond' }]);
  });

  it('a piece finished before is not newly all Bronze when its passages are cut again', async () => {
    const s = server();
    s.pieceLog.note({ userId: 'kid-a', scoreId: SCORE, level: 'silver', at: '2026-10-20T18:00:00.000Z' });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(await pearl(s)).toMatchObject({ status: 'none' });
  });
});
