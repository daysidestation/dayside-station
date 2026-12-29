// @vitest-environment node
// The weekly medallion contests and the Whole Piece pearl, end to end: takes saved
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
import { createPianoMedallionLog } from '../../../../learning/piano/server/composition/medallionLog.mjs';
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
let takes = 0; // attempt ids stay apart across servers
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'medallion-contests-')); logger.warn.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

/** Passages as `{ id: [firstBar, lastBar] }`. */
const planOf = (passages, scoreId = SCORE) => createCoachPlan({ scoreId, fingerprint: 'content-a', tempoMap: [{ onsetQuarter: 0, bpm: 100 }], certification: OLD_SILVER_POLICY,
  segments: Object.entries(passages).map(([id, [inMeasure, outMeasure]]) => ({ id, inMeasure, outMeasure, playableParts: ['rh', 'lh'] })) });
const TWO = planOf({ a: [0, 3], b: [4, 7] });

/**
 * One running server: the coach and the provider share its logs. `clock.ms` is its time.
 * `old`: the code from before medallions were dated, which kept no medallion log and noted no Bronze piece.
 */
function server({ ms = END + 2 * H, medallionLog = null, old = false } = {}) {
  const clock = { ms };
  const now = () => clock.ms;
  const configService = { getDataDir: () => root, getUserProfile: (id) => (KIDS.includes(id) ? { username: id } : null), getUserDir: (id) => path.join(root, 'users', id), getHouseholdAppConfig: () => ({}) };
  const usersDir = path.join(root, 'users');
  const told = vi.fn();
  const datastore = new YamlPianoStudioDatastore({ configService, logger });
  const attemptStore = new YamlPianoAttemptStore({ usersDir, clock: () => new Date(now()) });
  const pieceLog = createPianoPieceLog({ configService, logger, onEvidenceChanged: told });
  const medallions = medallionLog ?? createPianoMedallionLog({ configService, logger, onEvidenceChanged: told, now });
  const receiptStore = new YamlPianoLearnCoachStore({ usersDir });
  const service = new PianoLearnCoachService({ datastore, attemptStore, receiptStore, clock: () => new Date(now()), timezone: 'UTC',
    logger, pieceLog: old ? { note: (entry) => (entry.level === 'bronze' ? null : pieceLog.note(entry)) } : pieceLog, medallionLog: old ? null : medallions, skipping: { default: 'open' } });
  const provider = createPianoAchievementProvider({ gameHistory: { readGames: async () => ({ games: [], unread: [], fresh: false }) }, attemptStore, rungLog: { list: () => [] }, pieceLog, medallionLog: medallions, logger, now });
  /** One saved take of a plan's step, at `iso`. */
  const play = async (kid, plan, unit, skill, iso = TUESDAY, result = {}, key = KEY) => {
    const back = clock.ms;
    clock.ms = Date.parse(iso);
    const task = plan.tasks.find((item) => item.passageId === unit && item.skill === skill);
    if (!task) throw new Error(`no step ${unit} ${skill}`);
    const attempt_id = `${kid}-${clock.ms}-${takes += 1}`;
    attemptStore.save(kid, { attempt_id, status: 'completed', score: 1, purpose: 'practice', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, verdict: { passed: true },
      diagnostics: { expected_notes: 10, matched_notes: 10, wrong_notes: 0, missed_notes: 0 }, prompt: { exercise_id: plan.scoreId },
      context: { inputContractVersion: 'onsets-v1', learnCoachTask: task }, ...result });
    const body = { plan, event: { id: attempt_id, type: 'outcome', profileId: kid, task } };
    try { return { body, saved: await service.record(kid, key, body) }; } finally { clock.ms = back; }
  };
  /** Score tempo is earned on two passing takes. */
  const gold = async (kid, plan, unit, iso) => { await play(kid, plan, unit, 'mastery', iso); await play(kid, plan, unit, 'mastery', iso); };
  const line = (entry) => `${entry.unitId} ${entry.metal}`;
  const entries = (kid = 'kid-a') => medallions.list(kid).filter((entry) => entry.at).map(line);
  const undated = (kid = 'kid-a') => medallions.list(kid).filter((entry) => entry.at === null).map(line);
  return { clock, service, receiptStore, provider, pieceLog, medallions, datastore, told, play, gold, entries, undated };
}

const shownLevels = (line) => line.evidence.filter((item) => item.state === 'paid').map((item) => item.level);
const contest = (metal) => ({ id: `medallions-${metal}`, kind: 'activity-contest', match: { activity: `medallions-${metal}` }, reward: { gems: 1 }, tie: 'split', effective: { from: WEEK.from }, award: { category: `medallions-${metal}` } });
const wholePiece = { id: 'whole-piece', kind: 'milestone', match: { activity: 'piano-whole-piece' }, cap: { count: 1 }, reward: { pearls: 1 }, effective: { from: WEEK.from }, award: { category: 'whole-piece' } };
const RULES = [contest('bronze'), contest('silver'), contest('gold'), wholePiece];

/** Each learner's lines by rule id, once the week and its grace are over. */
async function price({ provider }, args = READ) {
  const evidence = await new CompositeAchievementEvidence({ providers: [provider], logger }).week(args);
  const ruleset = validateRuleset({ revision: 1, rules: RULES, awardsFrom: WEEK.from });
  return Object.fromEntries(KIDS.map((learnerId) => [learnerId, Object.fromEntries(evaluateEarnings({
    ruleset, learnerId, contests: evidence.contests, contestClosed: true, graceOver: { school: true, rings: true }, today: args.today,
    facts: { sectionDays: [], days: [], week: null, units: [], rings: null, achievements: { ...evidence.learners[learnerId], unavailable: [...evidence.unavailable, ...(evidence.learners[learnerId].unavailable ?? [])] } },
    windows: { school: args.week, rings: { from: new Date(FROM).toISOString(), to: new Date(FROM + 5.5 * 24 * H).toISOString() } },
  }).lines.map((line) => [line.ruleId, line]))]));
}
const statuses = async (s, metal = 'bronze') => { const lines = await price(s); return KIDS.map((kid) => lines[kid][`medallions-${metal}`].status); };
const scores = async (s, args = READ) => {
  const { contests } = await s.provider.week(args);
  return Object.fromEntries(['bronze', 'silver', 'gold'].map((metal) => [metal, contests[`medallions-${metal}`].standings.map((row) => row.score)]));
};
const medallionFile = (kid) => path.join(root, 'users', kid, 'apps/piano/medallion-log.yml');
const backdate = (kid) => {
  const file = medallionFile(kid);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/created: .*/, 'created: "2026-10-01T18:00:00.000Z"'));
};
/** Every read of this file fails, as for one the server may not open. */
function failToRead(locked) {
  const real = fs.readFileSync;
  return vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (file === locked) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return real(file, ...rest);
  });
}

describe('medallions from takes to gems', () => {
  it('a passage pays Bronze, a join Silver, and either pays Gold', async () => {
    const s = server({ ms: END + 7 * H });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [0, 0], gold: [0, 0] });
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [1, 0], gold: [0, 0] });
    await s.gold('kid-a', TWO, 'a');
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [1, 0], gold: [1, 0] });
    expect(s.medallions.list('kid-a')[0]).toEqual({ at: TUESDAY, scoreId: SCORE, unitId: 'a', metal: 'bronze', start: 0, end: 3, fingerprint: 'content-a' });
    s.clock.ms += H; // kid-b has no log: the first hour is waited out
    const lines = await price(s);
    expect(lines['kid-a']['medallions-bronze']).toMatchObject({ status: 'earned', amount: { gems: 1 }, winners: ['kid-a'], evidence: [{ value: 2, unit: 'medallions' }] });
    expect(lines['kid-b']['medallions-bronze']).toMatchObject({ status: 'none' });
    expect(s.told).toHaveBeenCalledWith('piano.medallion-log');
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

  it('credit from before the coach never becomes a medallion', async () => {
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
    expect((await s.provider.week(next)).contests['medallions-bronze'].closed).toBe(false);
  });

  it('a tie shares the gem', async () => {
    const s = server({ ms: END + 7 * H });
    for (const kid of KIDS) await s.play(kid, TWO, 'a', 'silver');
    const lines = await price(s);
    for (const kid of KIDS) expect(lines[kid]['medallions-bronze']).toMatchObject({ status: 'earned', sharedGem: true, amount: { gems: 0 }, winners: KIDS });
  });

  it('a log that throws never fails the take', async () => {
    const s = server({ medallionLog: { note() { throw new Error('boom'); } } });
    const { saved } = await s.play('kid-a', TWO, 'a', 'silver');
    expect(saved.state.summary.silver).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith('piano.learn.medallions-not-noted', expect.objectContaining({ userId: 'kid-a', error: 'boom' }));
  });

  it('a write the disk refuses never fails the take, and tells nobody of a medallion', async () => {
    const s = server();
    s.medallions.seed('kid-a', []);
    const open = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => {
      if (String(file).includes('medallion-log')) throw new Error('ENOSPC');
      return open(file, ...rest);
    });
    const { saved } = await s.play('kid-a', TWO, 'a', 'silver');
    expect(saved.state.summary.silver).toBe(1);
    expect(s.medallions.list('kid-a')).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('piano.medallion-log.append-failed', expect.objectContaining({ userId: 'kid-a', error: 'ENOSPC' }));
    expect(s.told).not.toHaveBeenCalledWith('piano.medallion-log');
  });

  it('a medallion listed twice counts on its earliest date', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    const text = fs.readFileSync(medallionFile('kid-a'), 'utf8');
    const entry = text.slice(text.indexOf('  - '));
    const old = entry.replace(TUESDAY, '2026-10-20T18:00:00.000Z');
    for (const both of [entry + old, old + entry]) {
      fs.writeFileSync(medallionFile('kid-a'), text.replace(entry, both));
      expect((await scores(s)).bronze).toEqual([0, 0]);
    }
  });

  it('an entry with a bad date or metal is ignored and reported once', async () => {
    const s = server({ ms: END + 7 * H });
    await s.play('kid-a', TWO, 'a', 'silver');
    const good = fs.readFileSync(medallionFile('kid-a'), 'utf8');
    fs.writeFileSync(medallionFile('kid-a'), `${good}  - { at: someday, scoreId: x, unitId: b, metal: bronze }\n  - { at: "${TUESDAY}", scoreId: x, unitId: b, metal: tin }\n  - null\n`);
    await s.provider.week(READ);
    s.clock.ms += H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
    expect((await scores(s)).bronze).toEqual([1, 0]);
    expect(logger.warn.mock.calls.filter(([name]) => name === 'piano.achievements.medallion-ignored')).toHaveLength(3);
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
    expect(s.entries()).toEqual(before);
  });

  it('a passage cut in two that keeps its id for the first half pays for neither', async () => {
    const s = server();
    await s.play('kid-a', planOf({ a: [0, 7] }), 'a', 'silver');
    const cut = planOf({ a: [0, 3], b: [4, 7] });
    for (const unit of ['a', 'b']) await s.play('kid-a', cut, unit, 'silver');
    expect(s.entries()).toEqual(['a bronze']);
  });

  it('an id dealt again to other bars is another passage', async () => {
    const s = server();
    await s.gold('kid-a', planOf({ a: [0, 3] }), 'a');
    const moved = planOf({ a: [8, 15] });
    await s.gold('kid-a', moved, 'a');
    await s.gold('kid-a', moved, 'a');
    expect(s.entries()).toEqual(['a bronze', 'a gold', 'a bronze', 'a gold']);
    expect(await scores(s)).toEqual({ bronze: [2, 0], silver: [0, 0], gold: [2, 0] });
  });

  it('a certificate stays with its bars: one new passage under a used id is not a whole piece', async () => {
    const s = server();
    await s.play('kid-a', planOf({ a: [0, 3], b: [4, 7], c: [8, 11] }), 'a', 'silver');
    const { saved } = await s.play('kid-a', planOf({ a: [4, 7], b: [8, 11] }), 'b', 'silver');
    expect(saved.state.summary).toMatchObject({ total: 2, silver: 1 });
    expect(s.pieceLog.list('kid-a')).toEqual([]);
  });

  it('Gold on bars that had only Bronze under an old id still pays, and so does a join of halves earned under old ids', async () => {
    const s = server();
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    const renamed = planOf({ x: [0, 3], y: [4, 7] });
    await s.gold('kid-a', renamed, 'x');
    await s.play('kid-a', renamed, 'join:x:y', 'silver');
    expect(s.entries()).toEqual(['a bronze', 'b bronze', 'x gold', 'join:x:y silver']);
  });

  it('medallions of another score never block these', async () => {
    const s = server();
    const other = 'files:sheets/march.mxl';
    s.medallions.note({ userId: 'kid-a', scoreId: other, at: TUESDAY, medallions: [{ unitId: 'old', metal: 'bronze' }, { unitId: 'a', metal: 'bronze' }],
      segments: [{ id: 'old', inMeasure: 0, outMeasure: 7 }, { id: 'a', inMeasure: 0, outMeasure: 3 }] });
    await s.play('kid-a', TWO, 'a', 'silver');
    expect(s.entries()).toHaveLength(3);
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

describe('a medallion log that cannot be seen never decides a gem', () => {
  /** kid-b leads; the server has read the week for longer than an hour. */
  const ready = async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    for (const unit of ['a', 'b']) await s.play('kid-b', TWO, unit, 'silver');
    // Logs older than the week, as every player's is after their first one.
    KIDS.forEach(backdate);
    await s.provider.week(READ);
    s.clock.ms += H;
    expect(await statuses(s)).toEqual(['none', 'earned']);
    return s;
  };

  it('unreadable, cut short or gone holds it for six hours after the close, then the others are judged', async () => {
    const s = await ready();
    const file = medallionFile('kid-b');
    const text = fs.readFileSync(file, 'utf8');
    const ways = {
      unreadable: () => { fs.writeFileSync(file, `${text}# changed\n`); const spy = failToRead(file); return () => spy.mockRestore(); },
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
    const file = medallionFile('kid-b');
    fs.renameSync(file, `${file}-x`);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    expect(fs.existsSync(file)).toBe(false);
    fs.renameSync(`${file}-x`, file);
    expect(s.entries('kid-b')).toEqual(['a bronze', 'b bronze']);
    await s.service.get('kid-b', KEY); // the medallion waited for the log to come back
    expect(s.entries('kid-b')).toEqual(['a bronze', 'b bronze', 'join:a:b silver']);
  });

  it('fewer entries than before, from a cut file or an older copy, is damage: read or append', async () => {
    const s = await ready();
    const file = medallionFile('kid-b');
    const text = fs.readFileSync(file, 'utf8');
    const short = text.slice(0, text.lastIndexOf('  - '));
    fs.writeFileSync(file, short);
    s.clock.ms = END + 6 * H - 1;
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    expect(fs.readFileSync(file, 'utf8')).toBe(short);
    fs.writeFileSync(file, text);
    s.clock.ms = END + 3 * H;
    expect(await statuses(s)).toEqual(['pending', 'pending']); // the join's medallion is not in it yet
    await s.service.get('kid-b', KEY);
    expect(s.entries('kid-b')).toEqual(['a bronze', 'b bronze', 'join:a:b silver']);
    expect(await statuses(s)).toEqual(['none', 'earned']);
  });

  it('a log cut short is damage after a restart too', async () => {
    await ready();
    const file = medallionFile('kid-b');
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, text.slice(0, text.lastIndexOf('  - ')));
    const s = server({ ms: END + 6 * H - 1 });
    expect(() => s.medallions.list('kid-b')).toThrow(/1 of 2/);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    fs.writeFileSync(file, text);
    await s.service.get('kid-b', KEY);
    expect(s.entries('kid-b')).toEqual(['a bronze', 'b bronze', 'join:a:b silver']);
  });

  it('a log with no count is read, and gets one', async () => {
    await ready();
    const file = medallionFile('kid-b');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/count: .*\n/, ''));
    const s = server();
    expect(s.entries('kid-b')).toHaveLength(2);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    expect(fs.readFileSync(file, 'utf8')).toMatch(/^count: 3$/m);
  });

  it('a log that still waits for the older medallions is not trusted, however old it is', async () => {
    await ready();
    const file = medallionFile('kid-b');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/seeded: .*/, 'seeded: null'));
    const s = server({ ms: END + 6 * H - 1 });
    expect(s.medallions.list('kid-b')).toHaveLength(2);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
  });

  it('a new medallion leaves the day the log was started as it was', async () => {
    const s = await ready();
    const { created } = s.medallions.readForWeek('kid-b', WEEK);
    await s.play('kid-b', TWO, 'join:a:b', 'silver');
    expect(server().medallions.readForWeek('kid-b', WEEK).created).toBe(created);
    expect(created).toBe('2026-10-01T18:00:00.000Z');
  });

  it('a log just written is remembered before anything has read it', async () => {
    const s = server();
    s.medallions.seed('kid-b', []);
    fs.renameSync(medallionFile('kid-b'), path.join(root, 'away'));
    expect(() => s.medallions.list('kid-b')).toThrow(/missing/);
  });

  it('a log started again after a restart, while the real one is missing, is doubted for six hours', async () => {
    const first = await ready();
    await first.play('kid-a', TWO, 'b', 'silver');
    fs.renameSync(medallionFile('kid-b'), path.join(root, 'away'));
    const s = server({ ms: END + 2 * H });
    await s.play('kid-b', planOf({ z: [20, 23] }), 'z', 'silver', '2026-11-08T18:00:00.000Z');
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H - 1;
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H;
    expect(await statuses(s)).toEqual(['earned', 'none']); // and never longer, so a child new this week holds nobody back
  });

  it('a player with no log has no medallions and holds nothing, once the server has been up an hour', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    backdate('kid-a');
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
    KIDS.forEach(backdate);
    expect(await statuses(server())).toEqual(['none', 'earned']);
  });
});

describe('Whole Piece, one pearl a week', () => {
  const pearl = async (s, kid = 'kid-a') => (await price(s))[kid]['whole-piece'];
  const shown = shownLevels;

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

  it('the final join first, then the passages: Silver, and Bronze in a later week', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'join:a:b', 'silver', '2026-10-28T18:00:00.000Z');
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    expect(shown(await pearl(s))).toEqual(['bronze']);
  });

  it('a piece all Gold before is not newly all Bronze', async () => {
    const s = server();
    s.pieceLog.note({ userId: 'kid-b', scoreId: SCORE, level: 'gold', at: '2026-10-20T18:00:00.000Z' });
    s.pieceLog.note({ userId: 'kid-b', scoreId: SCORE, level: 'bronze', at: TUESDAY });
    expect(await pearl(s, 'kid-b')).toMatchObject({ status: 'none' });
  });

  it('a Polish gem is not a diamond', async () => {
    const s = server();
    s.pieceLog.note({ userId: 'kid-a', scoreId: SCORE, level: 'polish-gem', at: TUESDAY });
    expect(await pearl(s)).toMatchObject({ status: 'none' });
  });
});

describe('medallions from before the log', () => {
  const FOUR = planOf({ a: [0, 3], b: [4, 7], c: [8, 11], d: [12, 15] });
  const october = '2026-10-20T18:00:00.000Z';
  const pearl = async (s) => (await price(s))['kid-a']['whole-piece'];
  /** Everything certified before medallions were dated. */
  const veteran = async () => {
    const before = server({ old: true });
    for (const unit of ['a', 'b', 'c', 'd', 'join:a:b', 'join:c:d', 'join:a:d']) await before.play('kid-a', FOUR, unit, 'silver', october);
    for (const unit of ['a', 'b', 'join:a:b']) await before.gold('kid-a', FOUR, unit, october);
  };

  it('are written once with no date, joins with their bars, and count in no week', async () => {
    await veteran();
    const s = server();
    await s.service.record('kid-a', KEY, { plan: FOUR, event: { id: 'pick', type: 'selection', profileId: 'kid-a', task: FOUR.tasks[0] } });
    expect(s.undated().sort()).toEqual(['a bronze', 'a gold', 'b bronze', 'b gold', 'c bronze', 'd bronze', 'join:a:b gold', 'join:a:b silver', 'join:a:d silver', 'join:c:d silver']);
    expect(s.medallions.list('kid-a').find((entry) => entry.unitId === 'join:c:d')).toMatchObject({ at: null, start: 8, end: 15, scoreId: SCORE });
    expect(s.pieceLog.list('kid-a').map((entry) => [entry.level, Boolean(entry.at)])).toEqual([['silver', true], ['bronze', false]]);
    expect(await scores(s)).toEqual({ bronze: [0, 0], silver: [0, 0], gold: [0, 0] });
    expect(logger.warn).not.toHaveBeenCalled();
    const list = vi.spyOn(s.datastore, 'listPractice');
    await s.play('kid-a', FOUR, 'c', 'silver');
    expect(list).not.toHaveBeenCalled();
  });

  it('splitting one old passage, or cutting the whole piece again, pays nothing', async () => {
    await veteran();
    const s = server();
    const split = planOf({ a: [0, 3], b: [4, 7], c: [8, 11], d1: [12, 13], d2: [14, 15] });
    for (const unit of ['d1', 'd2', 'join:c:d1', 'join:a:d1', 'join:a:d2']) await s.play('kid-a', split, unit, 'silver');
    const recut = planOf({ p: [0, 1], q: [2, 5], r: [6, 9], t: [10, 15] });
    for (const unit of ['p', 'q', 'r', 't', 'join:p:q', 'join:r:t', 'join:p:t']) await s.play('kid-a', recut, unit, 'silver');
    await s.gold('kid-a', recut, 'p');
    await s.gold('kid-a', recut, 'q');
    expect(s.entries()).toEqual([]);
    expect(await pearl(s)).toMatchObject({ status: 'none' });
  });

  it('joins leave out the passages with a ladder of their own, as the piece does', async () => {
    const plan = createCoachPlan({ scoreId: SCORE, fingerprint: 'content-a', tempoMap: [{ onsetQuarter: 0, bpm: 100 }], certification: OLD_SILVER_POLICY,
      segments: ['a', 'x', 'b', 'c'].map((id, at) => ({ id, inMeasure: at * 4, outMeasure: at * 4 + 3, playableParts: ['rh', 'lh'],
        ...(id === 'x' ? { authoredLadder: true, ladder: [{ id: 'right', sets: 1, reps: 2, effectiveParts: ['rh'], mode: 'free', completes: 'passage' }] } : {}) })) });
    expect(plan.segments.filter((segment) => segment.kind === 'join').map((segment) => segment.id)).toEqual(['join:a:b', 'join:a:c']);
    const before = server({ old: true });
    for (const unit of ['a', 'b', 'c', 'join:a:b', 'join:a:c']) await before.play('kid-a', plan, unit, 'silver', october);
    const s = server();
    await s.service.record('kid-a', KEY, { plan, event: { id: 'pick', type: 'selection', profileId: 'kid-a', task: plan.tasks[0] } });
    expect(s.undated().filter((item) => item.startsWith('join')).sort()).toEqual(['join:a:b silver', 'join:a:c silver']);
    expect(s.medallions.list('kid-a').find((entry) => entry.unitId === 'join:a:c')).toMatchObject({ start: 0, end: 15 });
    // Cut again without it, the whole piece is the same music.
    await s.play('kid-a', planOf({ p: [0, 7], q: [8, 15] }), 'join:p:q', 'silver');
    expect(s.entries()).toEqual([]);
  });

  it('Silver and Gold of a whole piece are written too', async () => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'join:a:b', 'silver', october);
    for (const unit of ['a', 'b']) await before.gold('kid-a', TWO, unit, october);
    fs.renameSync(path.join(root, 'users/kid-a/apps/piano/piece-log.yml'), path.join(root, 'away'));
    const s = server();
    await s.service.record('kid-a', KEY, { plan: TWO, event: { id: 'pick', type: 'selection', profileId: 'kid-a', task: TWO.tasks[0] } });
    expect(s.pieceLog.list('kid-a').map((entry) => [entry.at, entry.level])).toEqual([[null, 'bronze'], [null, 'silver'], [null, 'gold']]);
  });

  it('a practice take at score tempo is no Gold', async () => {
    const before = server({ old: true });
    for (const unit of ['a', 'b', 'c', 'd', 'join:a:b']) await before.play('kid-a', FOUR, unit, 'silver', october);
    const record = before.datastore.getPractice('kid-a', KEY);
    const mastery = JSON.parse(FOUR.tasks.find((task) => task.passageId === 'join:a:b' && task.mastery).key);
    for (const tag of ['rhythm', 'memory', 'step-down']) record.learnCoach.achievements[JSON.stringify([...mastery, [tag, 1]])] = { at: october };
    before.datastore.savePractice('kid-a', KEY, record);
    const s = server();
    await s.service.record('kid-a', KEY, { plan: FOUR, event: { id: 'pick', type: 'selection', profileId: 'kid-a', task: FOUR.tasks[0] } });
    expect(s.undated().filter((item) => item.startsWith('join'))).toEqual(['join:a:b silver']);
  });

  it('a medallion earned in that same first take is dated', async () => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', october);
    const s = server();
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(s.undated()).toEqual(['a bronze']);
    expect(s.entries()).toEqual(['b bronze']);
    expect(shownLevels(await pearl(s))).toEqual(['bronze']);
  });

  it('come from every piece the child has, and from states kept for older content', async () => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', october);
    const record = before.datastore.getPractice('kid-a', KEY);
    before.datastore.savePractice('kid-a', KEY, { ...record, learnCoach: undefined, learnCoachArchive: { x: record.learnCoach } });
    before.datastore.savePractice('kid-a', 'files-sheets-march-mxl', { learnCoach: { ...record.learnCoach, scoreId: 'files:sheets/march.mxl' } });
    const s = server();
    await s.play('kid-a', planOf({ n: [0, 1] }), 'n', 'silver');
    expect(s.medallions.list('kid-a').map((entry) => entry.scoreId).sort()).toEqual(['files:sheets/march.mxl', SCORE]);
    expect(s.entries()).toEqual([]);
  });

  it('a child with nothing certified is looked at once', async () => {
    const s = server();
    const list = vi.spyOn(s.datastore, 'listPractice');
    for (const id of ['one', 'two']) await s.service.record('kid-a', KEY, { plan: TWO, event: { id, type: 'selection', profileId: 'kid-a', task: TWO.tasks[0] } });
    expect(list).toHaveBeenCalledTimes(1);
    expect(s.medallions.list('kid-a')).toEqual([]);
  });

  it('a piece at Silver in the log whose passages were cut again before this shipped is not newly all Bronze', async () => {
    await veteran();
    const recut = planOf({ p: [0, 7], q: [8, 13], r: [14, 15] });
    await server({ old: true }).play('kid-a', recut, 'p', 'silver', october);
    const s = server();
    for (const unit of ['q', 'r']) await s.play('kid-a', recut, unit, 'silver');
    expect(await pearl(s)).toMatchObject({ status: 'none' });
  });

  it('a failure for one moment is tried again before the take is saved, so its medallion is dated', async () => {
    const s = server();
    vi.spyOn(s.datastore, 'listPractice').mockImplementationOnce(() => { throw new Error('EIO'); });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(s.undated()).toEqual([]);
    expect(s.entries()).toEqual(['a bronze', 'b bronze']);
    expect(shownLevels(await pearl(s))).toEqual(['bronze']);
  });

  it('a second failure is not tried again until the take is in the summary', async () => {
    const s = server();
    vi.spyOn(s.datastore, 'listPractice').mockImplementationOnce(() => { throw new Error('EIO'); }).mockImplementationOnce(() => { throw new Error('EIO'); });
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(s.undated()).toEqual(['a bronze']);
    expect(s.entries()).toEqual(['b bronze']);
  });

  it('one damaged practice file is left out with a warning, and the other pieces are read', async () => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', october);
    before.datastore.savePractice('kid-a', 'files-other-mxl', { learnCoach: null });
    fs.writeFileSync(path.join(root, 'users/kid-a/apps/piano/practice/files-other-mxl.yml'), 'learnCoach: {a: [1,\n  b: "x');
    const s = server();
    await s.play('kid-a', TWO, 'b', 'silver');
    expect(s.undated()).toEqual(['a bronze']);
    expect(s.entries()).toEqual(['b bronze']);
    expect(logger.warn).toHaveBeenCalledWith('piano.practice.unreadable', expect.objectContaining({ userId: 'kid-a', scoreKey: 'files-other-mxl' }));
    expect(logger.warn).not.toHaveBeenCalledWith('piano.learn.medallions-not-seeded', expect.anything());
  });

  it.each(['in the same process', 'after a restart'])('while they cannot be read, the contest is held for six hours: %s', async (when) => {
    let s = server();
    for (const unit of ['a']) await s.play('kid-b', TWO, unit, 'silver');
    backdate('kid-b');
    s.datastore.savePractice('kid-a', 'files-other-mxl', { learnCoach: null });
    const spy = failToRead(path.join(root, 'users/kid-a/apps/piano/practice/files-other-mxl.yml'));
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    if (when.startsWith('after')) s = server();
    await s.provider.week(READ);
    s.clock.ms = END + 6 * H - 1;
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H;
    expect(await statuses(s)).toEqual(['none', 'earned']);
    spy.mockRestore();
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(s.undated()).toEqual(['a bronze', 'b bronze']);
    expect(() => s.medallions.readForWeek('kid-a', WEEK)).not.toThrow();
  });

  it.each(['the piece is opened', 'a take is saved'])('a save from before the restart is finished only after the older medallions are read: %s', async (first) => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', october);
    const recut = planOf({ x: [0, 1], y: [2, 7] });
    const state = before.datastore.getPractice('kid-a', KEY).learnCoach;
    before.receiptStore.savePending('kid-a', KEY, { id: 'half', receipt: { signature: 's', revision: 9 },
      stateAfter: { ...state, revision: 9, summary: { ...state.summary, passages: [{ id: 'x', start: 0, end: 1, silver: null }, { id: 'y', start: 2, end: 7, silver: null }] } } });
    const s = server();
    if (first === 'the piece is opened') await s.service.get('kid-a', KEY);
    await s.play('kid-a', recut, 'x', 'silver');
    expect(s.undated()).toEqual(['a bronze']);
    expect(s.entries()).toEqual([]);
  });

  it('a log started this week holds the contest even while it is empty', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    backdate('kid-a');
    await s.service.record('kid-b', KEY, { plan: TWO, event: { id: 'pick', type: 'selection', profileId: 'kid-b', task: TWO.tasks[0] } });
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
  });

  it.each(['a practice record that cannot be read', 'a medallion log that cannot be written'])('%s: the take is saved, nothing is dated, and it is tried again', async (what) => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', october);
    before.datastore.savePractice('kid-a', 'files-other-mxl', { learnCoach: null });
    const s = server();
    let restore;
    if (what.startsWith('a practice')) {
      const spy = failToRead(path.join(root, 'users/kid-a/apps/piano/practice/files-other-mxl.yml'));
      restore = () => spy.mockRestore();
    } else {
      const open = fs.openSync;
      const spy = vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => { if (String(file).includes('medallion-log')) throw new Error('ENOSPC'); return open(file, ...rest); });
      restore = () => spy.mockRestore();
    }
    const { saved } = await s.play('kid-a', TWO, 'b', 'silver');
    restore();
    expect(saved.state.summary.silver).toBe(2);
    expect(s.medallions.list('kid-a')).toEqual([]);
    expect(s.pieceLog.list('kid-a').filter((entry) => entry.at)).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('piano.learn.medallions-not-seeded', expect.objectContaining({ userId: 'kid-a' }));
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(s.undated().filter((item) => /^(a|b) /.test(item)).length).toBeGreaterThanOrEqual(2);
    expect(s.entries()).toEqual(['join:a:b silver']);
  });
});

describe('credit in the practice record from before the coach', () => {
  /** `passages` as the older Learn kept them, for a plan whose ids have changed since. */
  const older = (passages) => server({ old: true }).datastore.savePractice('kid-a', KEY, { learn: { passages } });
  const levels = (s) => s.pieceLog.list('kid-a').map((entry) => entry.level);

  it.each(['complete', 'testedOut'])('a passage it marks %s pays no medallion for its bars again', async (mark) => {
    older({ 'm0-3': { [mark]: true }, 'm4-7': { complete: false, rungs: {} }, intro: { complete: true } });
    const s = server();
    await s.gold('kid-a', TWO, 'a');
    expect(s.entries()).toEqual([]);
    await s.gold('kid-a', TWO, 'b');
    expect(s.entries()).toEqual(['b bronze', 'b gold']);
  });

  it('counts whatever content it was earned on, and for a part of its bars', async () => {
    server({ old: true }).datastore.savePractice('kid-a', KEY, { fingerprint: { contentSha256: 'other' }, learn: { passages: { 'm0-7': { complete: true } } } });
    const s = server();
    const plan = planOf({ 'm0-7': [0, 7], n: [8, 11] });
    await s.gold('kid-a', plan, 'm0-7');
    await s.play('kid-a', TWO, 'a', 'silver');
    expect(s.entries()).toEqual([]);
  });

  it('a join over two of its passages is new work', async () => {
    older({ 'm0-3': { complete: true }, 'm4-7': { complete: true } });
    const s = server();
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(s.entries()).toEqual(['join:a:b silver']);
  });

  it('a piece it had whole is not newly all Bronze', async () => {
    older({ 'm0-3': { complete: true }, 'm4-7': { testedOut: true } });
    const s = server();
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    expect(levels(s)).toEqual([]);
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    expect(levels(s)).toEqual(['silver']);
  });

  it('a one-passage piece it had whole is new at no level', async () => {
    older({ 'm0-7': { complete: true } });
    const s = server();
    await s.gold('kid-a', planOf({ all: [0, 7] }), 'all');
    expect(levels(s)).toEqual([]);
    expect(s.entries()).toEqual([]);
  });

  it.each([[['a', 'b']], [['b', 'a']]])('with one passage left, the piece is all Bronze with that passage: played %s', async (order) => {
    older({ 'm0-3': { complete: true } });
    const s = server();
    const at = [];
    for (const unit of order) { await s.play('kid-a', TWO, unit, 'silver'); at.push(levels(s).length); }
    expect(at).toEqual(order[0] === 'a' ? [0, 1] : [1, 1]);
    expect(s.entries()).toEqual(['b bronze']);
  });
});

describe('certificates from before their bars were kept', () => {
  it('do not certify other bars under the same id: an old Silver bar never makes a piece all Bronze', async () => {
    const before = server({ old: true });
    const old = planOf({ a: [0, 3], b: [4, 7], c: [8, 11] });
    for (const unit of ['a', 'b', 'c']) await before.play('kid-a', old, unit, 'silver', '2026-10-20T18:00:00.000Z');
    const record = before.datastore.getPractice('kid-a', KEY);
    for (const entry of Object.values(record.learnCoach.silverBar)) { delete entry.start; delete entry.end; }
    before.datastore.savePractice('kid-a', KEY, record);
    const s = server();
    const cut = planOf({ a: [12, 15], b: [16, 19], c: [20, 23], d: [24, 27] });
    const first = await s.play('kid-a', cut, 'd', 'silver');
    expect(first.saved.state.summary).toMatchObject({ total: 4, silver: 1 });
    // The save above replaced the summary: the bars must be in the state by now, for every unit.
    const next = await s.play('kid-a', cut, 'a', 'silver');
    expect(next.saved.state.summary).toMatchObject({ total: 4, silver: 2 });
    expect(s.pieceLog.list('kid-a').filter((entry) => entry.at)).toEqual([]);
  });
});

describe('a stop in the middle of a save', () => {
  const stopped = async (s, target, method) => {
    vi.spyOn(s[target], method).mockImplementationOnce(() => { throw new Error('stopped'); });
    await expect(s.play('kid-a', TWO, 'b', 'silver')).rejects.toThrow('stopped');
  };
  const both = [[TUESDAY, 'a bronze'], [TUESDAY, 'b bronze']];
  const dated = (s) => s.medallions.list('kid-a').map((entry) => [entry.at, `${entry.unitId} ${entry.metal}`]);

  it.each([
    ['before the practice record is saved', 'datastore', 'savePracticeAtomic', 1],
    ['before the receipt is saved', 'receiptStore', 'saveReceipt', 1],
    ['after the medallions are noted', 'receiptStore', 'clearPending', 2],
  ])('%s: the medallions and the piece level are noted once, at the time of the take', async (_when, target, method, noted) => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    await stopped(s, target, method);
    expect(dated(s)).toHaveLength(noted); // never a medallion for a take that is not saved
    const next = server({ ms: END + 5 * H });
    await next.service.get('kid-a', KEY);
    await next.service.get('kid-a', KEY);
    expect(dated(next)).toEqual(both);
    expect(next.pieceLog.list('kid-a').map((entry) => [entry.at, entry.level])).toEqual([[TUESDAY, 'bronze']]);
  });

  it('a stopped take whose older medallions could not be read at first is dated', async () => {
    const s = server();
    vi.spyOn(s.datastore, 'listPractice').mockImplementationOnce(() => { throw new Error('EIO'); });
    await stopped(s, 'datastore', 'savePracticeAtomic');
    const next = server();
    await next.service.get('kid-a', KEY);
    expect(dated(next)).toEqual([[TUESDAY, 'b bronze']]);
  });

  it('a stopped take whose older medallions could not be read twice stays undated', async () => {
    const s = server();
    vi.spyOn(s.datastore, 'listPractice').mockImplementationOnce(() => { throw new Error('EIO'); }).mockImplementationOnce(() => { throw new Error('EIO'); });
    await stopped(s, 'datastore', 'savePracticeAtomic');
    const next = server();
    await next.service.get('kid-a', KEY);
    await next.play('kid-a', TWO, 'a', 'silver');
    expect(next.entries()).toEqual(['a bronze']);
    expect(next.undated()).toEqual(['b bronze']);
  });
});

describe('a medallion whose write failed', () => {
  const MARCH = 'files:sheets/march.mxl';
  const later = '2026-11-05T18:00:00.000Z';
  /** Writes of this log fail until restored. */
  const failToWrite = (name) => {
    const open = fs.openSync;
    return vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => { if (String(file).includes(name)) throw new Error('ENOSPC'); return open(file, ...rest); });
  };
  const dated = (s) => s.medallions.list('kid-a').map((entry) => [entry.at, `${entry.unitId} ${entry.metal}`]);
  const levels = (s) => s.pieceLog.list('kid-a').map((entry) => [entry.at, entry.level]);
  const pick = (s, plan = TWO, key = KEY) => s.service.record('kid-a', key, { plan, event: { id: `pick-${takes += 1}`, type: 'selection', profileId: 'kid-a', task: plan.tasks[0] } });

  it.each(['medallion-log', 'piece-log'])('%s: is noted at the next event, with the time of its take', async (name) => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    const spy = failToWrite(name);
    await s.play('kid-a', TWO, 'b', 'silver', later);
    spy.mockRestore();
    await pick(s);
    await pick(s);
    expect(dated(s)).toEqual([[TUESDAY, 'a bronze'], [later, 'b bronze']]);
    expect(levels(s)).toEqual([[later, 'bronze']]);
    expect(s.receiptStore.loadPending('kid-a', KEY)).toBeNull();
  });

  it('several takes are kept until the write works, also over a restart', async () => {
    const s = server();
    s.medallions.seed('kid-a', []);
    const spy = failToWrite('medallion-log');
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver', later);
    await pick(s);
    spy.mockRestore();
    const next = server();
    await next.service.get('kid-a', KEY);
    expect(dated(next)).toEqual([[TUESDAY, 'a bronze'], [later, 'b bronze']]);
  });

  it.each(['in the same process', 'after a restart'])('is noted at an event on another piece too: %s', async (when) => {
    let s = server();
    s.medallions.seed('kid-a', []);
    const spy = failToWrite('medallion-log');
    await s.play('kid-a', TWO, 'a', 'silver');
    spy.mockRestore();
    if (when.startsWith('after')) s = server();
    await pick(s, planOf({ a: [0, 3] }, MARCH), 'files-sheets-march-mxl');
    expect(dated(s)).toEqual([[TUESDAY, 'a bronze']]);
  });

  it('waits for the medallions from before the log too, and is then judged against them', async () => {
    const before = server({ old: true });
    await before.play('kid-a', TWO, 'a', 'silver', '2026-10-20T18:00:00.000Z');
    const record = before.datastore.getPractice('kid-a', KEY);
    before.datastore.savePractice('kid-a', KEY, { ...record, learnCoach: undefined, learnCoachArchive: { x: record.learnCoach } });
    before.datastore.savePractice('kid-a', 'files-other-mxl', { learnCoach: null });
    const real = fs.readFileSync;
    const reads = vi.spyOn(fs, 'readFileSync');
    const refuse = (name) => reads.mockImplementation((file, ...rest) => { if (String(file).endsWith(name)) throw new Error('EACCES'); return real(file, ...rest); });
    refuse('files-other-mxl.yml');
    await pick(server()); // leaves an empty log that is not seeded
    const s = server();
    refuse('medallion-log.yml');
    await s.play('kid-a', planOf({ n: [0, 1] }), 'n', 'silver');
    refuse('files-other-mxl.yml');
    await pick(s);
    expect(s.medallions.list('kid-a')).toEqual([]);
    reads.mockRestore();
    await pick(s);
    expect(dated(s)).toEqual([[null, 'a bronze']]);
    expect(s.receiptStore.loadPending('kid-a', KEY)).toBeNull();
  });

  it('one piece finished does not end the wait while another is owed medallions', async () => {
    const s = server();
    for (const kid of KIDS) { await s.play(kid, TWO, 'a', 'silver'); backdate(kid); }
    const march = planOf({ m: [0, 3] }, MARCH);
    const writes = failToWrite('medallion-log');
    await s.play('kid-a', TWO, 'b', 'silver');
    await s.play('kid-a', march, 'm', 'silver', later, {}, 'files-sheets-march-mxl');
    writes.mockRestore();
    await s.service.get('kid-a', KEY); // finishes the first piece alone
    expect(dated(s)).toHaveLength(2);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    await pick(s);
    expect(dated(s)).toHaveLength(3);
    expect(await statuses(s)).toEqual(['earned', 'none']);
  });

  it('a later take waits for an earlier one whose medallion could not be written', async () => {
    const s = server();
    s.medallions.seed('kid-a', []);
    const spy = failToWrite('medallion-log');
    await s.play('kid-a', TWO, 'a', 'silver');
    spy.mockRestore();
    // Only the first take's medallion fails again: the second must not be written before it.
    const note = s.medallions.note.bind(s.medallions);
    vi.spyOn(s.medallions, 'note').mockImplementation((entry) => { if (entry.at === TUESDAY) throw new Error('EIO'); return note(entry); });
    await s.play('kid-a', TWO, 'b', 'silver', later);
    expect(dated(s)).toEqual([]);
    vi.restoreAllMocks();
    await pick(s);
    expect(dated(s)).toEqual([[TUESDAY, 'a bronze'], [later, 'b bronze']]);
  });

  it('a damaged save of another piece does not fail this take, or stop a third piece being noted', async () => {
    const first = server();
    first.medallions.seed('kid-a', []);
    const spy = failToWrite('medallion-log');
    await first.play('kid-a', planOf({ m: [0, 3] }, MARCH), 'm', 'silver', later, {}, 'files-sheets-march-mxl');
    spy.mockRestore();
    const dir = path.join(root, 'users/kid-a/apps/piano/learn-coach/files-damaged-mxl');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pending.yml'), 'earned: [: broken');
    const s = server();
    const { saved } = await s.play('kid-a', TWO, 'a', 'silver');
    expect(saved.state.summary.silver).toBe(1);
    expect(dated(s)).toEqual([[later, 'm bronze'], [TUESDAY, 'a bronze']]);
  });

  it.each(['the medallion log', 'the piece log'])('the wait is known after a restart, before the child plays again: %s', async (which) => {
    const first = server();
    for (const kid of KIDS) { await first.play(kid, TWO, 'a', 'silver'); backdate(kid); }
    const spy = failToWrite(which === 'the medallion log' ? 'medallion-log' : 'piece-log');
    await first.play('kid-a', TWO, 'b', 'silver');
    spy.mockRestore();
    const s = server();
    expect(await statuses(s)).toEqual(which === 'the medallion log' ? ['pending', 'pending'] : ['earned', 'none']);
    if (which === 'the piece log') expect((await price(s))['kid-a']['whole-piece']).toMatchObject({ status: 'indeterminate' });
  });

  it('holds the contest for six hours while it waits', async () => {
    const s = server();
    for (const kid of KIDS) { await s.play(kid, TWO, 'a', 'silver'); backdate(kid); }
    const spy = failToWrite('medallion-log');
    await s.play('kid-a', TWO, 'b', 'silver');
    await s.provider.week(READ);
    s.clock.ms = END + 6 * H - 1;
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    spy.mockRestore();
    await pick(s);
    s.clock.ms = END + 3 * H;
    expect(await statuses(s)).toEqual(['earned', 'none']);
  });
});

describe('a piece log that is damaged', () => {
  const later = '2026-11-05T18:00:00.000Z';
  const october = '2026-10-20T18:00:00.000Z';
  const file = () => path.join(root, 'users/kid-a/apps/piano/piece-log.yml');
  const levels = (s) => s.pieceLog.list('kid-a').map((entry) => [entry.at, entry.level]);
  const dated = (s) => s.medallions.list('kid-a').map((entry) => [entry.at, `${entry.unitId} ${entry.metal}`]);
  const pick = (s, plan = TWO, key = KEY) => s.service.record('kid-a', key, { plan, event: { id: `pick-${takes += 1}`, type: 'selection', profileId: 'kid-a', task: plan.tasks[0] } });
  const pearl = async (s, kid = 'kid-a') => (await price(s))[kid]['whole-piece'];
  /** Both children have logs from before the week. */
  const both = async () => {
    const s = server();
    await s.play('kid-b', TWO, 'a', 'silver');
    await pick(s);
    KIDS.forEach(backdate);
    return s;
  };
  /** Damages the log; answers how to put it back. */
  const damage = (text = 'entries: [: broken') => {
    const whole = fs.existsSync(file()) ? fs.readFileSync(file(), 'utf8') : null;
    fs.writeFileSync(file(), text);
    return () => fs.writeFileSync(file(), whole ?? 'schema: piano.piece-log/v1\nentries: []\n');
  };

  it.each(['in the same process', 'after a restart'])('the medallions are written and win, and the level follows with the date of its take: %s', async (when) => {
    let s = await both();
    const repair = damage();
    const again = () => { if (when.startsWith('after')) s = server(); };
    await s.play('kid-a', TWO, 'a', 'silver');
    await s.play('kid-a', TWO, 'b', 'silver', later);
    expect(s.entries()).toEqual(['a bronze', 'b bronze']);
    again();
    await s.play('kid-a', TWO, 'join:a:b', 'silver', '2026-11-06T18:00:00.000Z');
    expect(s.entries()).toEqual(['a bronze', 'b bronze', 'join:a:b silver']);
    again();
    expect(await statuses(s)).toEqual(['earned', 'none']); // no six hours to wait
    expect(await statuses(s, 'silver')).toEqual(['earned', 'none']);
    expect(await pearl(s)).toMatchObject({ status: 'indeterminate' });
    repair();
    again();
    expect(await pearl(s)).toMatchObject({ status: 'indeterminate' }); // readable, and the levels are still owed
    expect(await statuses(s)).toEqual(['earned', 'none']);
    await pick(s);
    expect(levels(s)).toEqual([[later, 'bronze'], ['2026-11-06T18:00:00.000Z', 'silver']]);
    expect(dated(s)).toHaveLength(3);
    expect(s.receiptStore.loadPending('kid-a', KEY)).toBeNull();
    expect(await pearl(s)).toMatchObject({ status: 'earned' });
  });

  it.each(['its log is damaged', 'a level is owed'])('one child\'s pearl is unknown, the other child\'s is paid: %s', async (why) => {
    const s = await both();
    await s.play('kid-b', TWO, 'b', 'silver');
    const repair = damage();
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    if (why === 'a level is owed') repair();
    expect(await pearl(s)).toMatchObject({ status: 'indeterminate' });
    expect(await pearl(s, 'kid-b')).toMatchObject({ status: 'earned' });
    const { learners, unavailable } = await s.provider.week(READ);
    expect(unavailable).toEqual([]);
    expect(learners['kid-b']).not.toHaveProperty('unavailable');
    // A Polish level never waits in a pending take, so only a damaged log hides those.
    expect(learners['kid-a'].unavailable).toEqual(why === 'a level is owed' ? ['piano-piece', 'piano-whole-piece'] : ['piano-piece', 'piano-polish-gem', 'piano-polish-diamond', 'piano-whole-piece']);
  });

  it('what a save owes is looked at again while a file could not be read', async () => {
    const first = await both();
    const repair = damage();
    for (const unit of ['a', 'b']) await first.play('kid-a', TWO, unit, 'silver');
    repair();
    // Its medallions are written and only the level is owed, which cannot be told while the medallion log will not open.
    const s = server();
    const log = failToRead(medallionFile('kid-a'));
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    log.mockRestore();
    expect(await statuses(s)).toEqual(['earned', 'none']);
  });

  it('a save that cannot be read may owe a medallion: the contest waits until it can', async () => {
    const first = await both();
    const open = fs.openSync;
    const writes = vi.spyOn(fs, 'openSync').mockImplementation((name, ...rest) => { if (String(name).includes('medallion-log')) throw new Error('ENOSPC'); return open(name, ...rest); });
    await first.play('kid-a', TWO, 'a', 'silver');
    writes.mockRestore();
    const s = server();
    const save = failToRead(path.join(root, 'users/kid-a/apps/piano/learn-coach', KEY, 'pending.yml'));
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    save.mockRestore();
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    await pick(s);
    expect(await statuses(s)).toEqual(['earned', 'earned']);
  });

  /** kid-a's save carries a medallion that could not be written. Answers its file. */
  const owing = async () => {
    const first = await both();
    const open = fs.openSync;
    const writes = vi.spyOn(fs, 'openSync').mockImplementation((name, ...rest) => { if (String(name).includes('medallion-log')) throw new Error('ENOSPC'); return open(name, ...rest); });
    await first.play('kid-a', TWO, 'a', 'silver');
    writes.mockRestore();
    return { first, save: path.join(root, 'users/kid-a/apps/piano/learn-coach', KEY, 'pending.yml') };
  };
  const reported = (name = 'piano.learn.owed-unreadable') => logger.warn.mock.calls.filter(([event]) => event === name).length;

  it.each([['is damaged', 'earned: [: broken'], ['is empty', ''], ['has no identity', 'earned: []\n']])('a save that %s holds like one that will not open, after a restart, and is reported once', async (_what, text) => {
    const { save } = await owing();
    const whole = fs.readFileSync(save, 'utf8');
    fs.writeFileSync(save, text);
    const s = server();
    for (let i = 0; i < 3; i += 1) expect(await statuses(s)).toEqual(['pending', 'pending']);
    expect(await pearl(s)).toMatchObject({ status: 'indeterminate' });
    expect(await pearl(s, 'kid-b')).not.toMatchObject({ status: 'indeterminate' });
    expect(reported()).toBe(1);
    // Playing another piece does not settle what this one owes, nor report it again.
    const before = reported('piano.learn.medallions-not-noted');
    await pick(s, planOf({ m: [0, 3] }, 'files:sheets/march.mxl'), 'files-sheets-march-mxl');
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    expect(reported()).toBe(1);
    expect(reported('piano.learn.medallions-not-noted')).toBe(before);
    // Read again once it is mended: the medallion is known to be owed, then written.
    fs.writeFileSync(save, whole);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    await pick(s);
    expect(await statuses(s)).toEqual(['earned', 'earned']);
  });

  it('a save that stays damaged holds the contest for six hours, and its child\'s pearl for as long as it lasts', async () => {
    const { save } = await owing();
    fs.writeFileSync(save, 'earned: [: broken');
    const s = server({ ms: END + 6 * H - 1 });
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H;
    expect(await statuses(s)).toEqual(['none', 'earned']);
    expect(await pearl(s)).toMatchObject({ status: 'indeterminate' });
  });

  it('a save that could not be read once and has gone since holds nothing', async () => {
    const { save } = await owing();
    fs.writeFileSync(save, 'earned: [: broken');
    const s = server();
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    fs.renameSync(save, `${save}.gone`);
    expect(await statuses(s)).toEqual(['none', 'earned']);
    expect(await pearl(s)).toMatchObject({ status: 'none' });
  });

  it.each(['has gone', 'is damaged, then has gone'])('a medallion known to be owed stays owed when its save %s', async (what) => {
    const { first: s, save } = await owing();
    // Another save will not read, so the saves are looked through again each time.
    const other = path.join(root, 'users/kid-a/apps/piano/learn-coach/files-other-mxl/pending.yml');
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, 'earned: [: broken');
    const restarted = server();
    expect(await statuses(restarted)).toEqual(['pending', 'pending']);
    if (what.startsWith('is damaged')) { fs.writeFileSync(save, 'earned: [: broken'); await statuses(restarted); }
    for (const file of [save, other]) fs.renameSync(file, `${file}.gone`);
    expect(await statuses(restarted)).toEqual(['pending', 'pending']);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
  });

  it.each(['another piece is played', 'the piece is opened'])('a medallion known to be owed stays owed when its save has gone and %s', async (what) => {
    const { first: s, save } = await owing();
    fs.renameSync(save, `${save}.gone`);
    if (what.startsWith('another')) await pick(s, planOf({ m: [0, 3] }, 'files:sheets/march.mxl'), 'files-sheets-march-mxl');
    else await s.service.get('kid-a', KEY);
    expect(await statuses(s)).toEqual(['pending', 'pending']);
    s.clock.ms = END + 6 * H; // and no longer than any other log that cannot be read
    expect(await statuses(s)).toEqual(['none', 'earned']);
  });

  it('a save that is mended and then damaged again is reported again', async () => {
    const { save } = await owing();
    const whole = fs.readFileSync(save, 'utf8');
    // Another save stays damaged, so the saves are looked through at every reading.
    const other = path.join(root, 'users/kid-a/apps/piano/learn-coach/files-other-mxl/pending.yml');
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, 'earned: [: broken');
    const s = server();
    const about = () => logger.warn.mock.calls.filter(([event, data]) => event === 'piano.learn.owed-unreadable' && data.scoreKey === KEY).length;
    for (const [text, times] of [['earned: [: broken', 1], [whole, 1], ['earned: [: still broken', 2]]) {
      fs.writeFileSync(save, text);
      for (let i = 0; i < 2; i += 1) expect(await statuses(s)).toEqual(['pending', 'pending']);
      expect(about()).toBe(times);
    }
    expect(reported()).toBe(3); // the other one, once
  });

  it('saves that cannot be listed may owe a medallion too: the contest waits until they can', async () => {
    const s = await both();
    const restarted = server();
    const real = fs.readdirSync;
    const folder = path.join(root, 'users/kid-a/apps/piano/learn-coach');
    const spy = vi.spyOn(fs, 'readdirSync').mockImplementation((dir, ...rest) => { if (dir === folder) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(dir, ...rest); });
    expect(await statuses(restarted)).toEqual(['pending', 'pending']);
    expect(await pearl(restarted)).toMatchObject({ status: 'indeterminate' });
    spy.mockRestore();
    expect(await statuses(restarted)).toEqual(await statuses(s));
    expect(await statuses(restarted)).not.toContain('pending');
    expect(await pearl(restarted)).not.toMatchObject({ status: 'indeterminate' });
  });

  it('Silver and Gold do not wait for the older levels, only Bronze does', async () => {
    const before = server({ old: true });
    for (const unit of ['a', 'b']) await before.play('kid-a', TWO, unit, 'silver', october);
    before.datastore.savePractice('kid-a', 'files-other-mxl', { learnCoach: null });
    const spy = failToRead(path.join(root, 'users/kid-a/apps/piano/practice/files-other-mxl.yml'));
    const s = server();
    await s.play('kid-a', TWO, 'join:a:b', 'silver');
    for (const unit of ['a', 'b']) await s.gold('kid-a', TWO, unit, later);
    expect(levels(s)).toEqual([[TUESDAY, 'silver'], [later, 'gold']]);
    expect(s.receiptStore.loadPending('kid-a', KEY)).toBeNull();
    spy.mockRestore();
  });

  it('a file with no entries list is damaged too, and is never written over', async () => {
    const s = await both();
    for (const text of ['', 'schema: piano.piece-log/v1\n']) {
      damage(text);
      expect(await pearl(s)).toMatchObject({ status: 'indeterminate' });
      for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
      expect(fs.readFileSync(file(), 'utf8')).toBe(text);
    }
  });

  it('a save with medallions already written is not carried along again', async () => {
    const s = await both();
    damage();
    for (const unit of ['a', 'b']) await s.play('kid-a', TWO, unit, 'silver');
    await pick(s);
    const { earned } = s.receiptStore.loadPending('kid-a', KEY);
    expect(earned).toMatchObject([{ levels: ['bronze'], medallions: [], segments: [] }]);
  });

  describe('before the first event', () => {
    const FOUR = planOf({ a: [0, 3], b: [4, 7], c: [8, 11], d: [12, 15] });
    const veteran = async () => {
      const before = server({ old: true });
      for (const unit of ['a', 'b', 'c', 'd']) await before.play('kid-a', FOUR, unit, 'silver', october);
      return damage();
    };

    it('the older medallions are written, and the contest is priced', async () => {
      await veteran();
      const s = server();
      await s.play('kid-b', TWO, 'a', 'silver');
      await s.play('kid-a', planOf({ a: [0, 3], b: [4, 7], c: [8, 11], d: [12, 15], e: [16, 19], f: [20, 23] }), 'e', 'silver');
      await s.play('kid-a', planOf({ a: [0, 3], b: [4, 7], c: [8, 11], d: [12, 15], e: [16, 19], f: [20, 23] }), 'f', 'silver');
      KIDS.forEach(backdate);
      expect(s.undated().sort()).toEqual(['a bronze', 'b bronze', 'c bronze', 'd bronze']);
      expect(s.entries()).toEqual(['e bronze', 'f bronze']);
      const next = server();
      expect(await statuses(next)).toEqual(['earned', 'none']);
    });

    it.each(['repaired in the same process', 'repaired after a restart'])('an old piece, cut again and replayed meanwhile, pays no pearl: %s', async (when) => {
      const repair = await veteran();
      let s = server();
      const recut = planOf({ p: [0, 5], q: [6, 9], r: [10, 15] });
      await s.play('kid-a', recut, 'p', 'silver');
      await s.play('kid-a', recut, 'q', 'silver');
      repair();
      if (when.endsWith('restart')) s = server();
      await s.play('kid-a', recut, 'r', 'silver', later);
      expect(levels(s)).toEqual([[null, 'bronze']]);
      expect(await pearl(s)).toMatchObject({ status: 'none' });
      expect(s.entries()).toEqual([]);
    });

    it('Bronze is judged after the older levels are written, also when that failed a moment before', async () => {
      (await veteran())();
      const s = server();
      const recut = planOf({ p: [0, 7], q: [8, 15] });
      const fails = () => { throw new Error('EIO'); };
      vi.spyOn(s.pieceLog, 'seed').mockImplementationOnce(fails).mockImplementationOnce(fails);
      for (const unit of ['p', 'q']) await s.play('kid-a', recut, unit, 'silver');
      expect(levels(s)).toEqual([[null, 'bronze']]);
      expect(await pearl(s)).toMatchObject({ status: 'none' });
    });

    it('a piece that is new meanwhile keeps its date', async () => {
      const repair = await veteran();
      const s = server();
      const march = planOf({ m: [0, 3] }, 'files:sheets/march.mxl');
      await s.play('kid-a', FOUR, 'join:a:b', 'silver');
      await s.play('kid-a', march, 'm', 'silver', later, {}, 'files-sheets-march-mxl');
      repair();
      await pick(s);
      const entries = s.pieceLog.list('kid-a').map((entry) => [entry.scoreId, entry.at, entry.level]);
      expect(entries).toContainEqual(['files:sheets/march.mxl', later, 'bronze']);
      expect(entries).toContainEqual([SCORE, null, 'bronze']);
      expect(await pearl(s)).toMatchObject({ status: 'earned' });
    });
  });
});

describe('the medallion log in memory', () => {
  it('is parsed once per change, and a reader cannot change it', async () => {
    const s = server();
    await s.play('kid-a', TWO, 'a', 'silver');
    const reads = vi.spyOn(fs, 'readFileSync');
    const read = () => s.medallions.readForWeek('kid-a', WEEK).entries;
    read()[0].metal = 'gold';
    read().push('x');
    s.medallions.list('kid-a').length = 0;
    expect(read()).toMatchObject([{ metal: 'bronze' }]);
    expect(reads.mock.calls.filter(([file]) => String(file).includes('medallion-log'))).toEqual([]);
    // Changed by somebody else: read again.
    fs.writeFileSync(medallionFile('kid-a'), fs.readFileSync(medallionFile('kid-a'), 'utf8').replace('metal: bronze', 'metal: silver'));
    expect(read()).toMatchObject([{ metal: 'silver' }]);
  });
});
